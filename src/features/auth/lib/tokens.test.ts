import {
    generateVerificationToken,
    verifyToken,
} from "@/features/auth/lib/tokens";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

beforeEach(() => {
    resetDb();
});

describe("generateVerificationToken", () => {
    it("replaces older tokens and stores a 24h random token", async () => {
        db.verificationToken.create.mockImplementation(
            async ({ data }: { data: object }) => data,
        );

        const created = await generateVerificationToken("a@b.co");

        expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
            where: { identifier: "a@b.co" },
        });
        expect(created.identifier).toBe("a@b.co");
        expect(created.token).toMatch(/^[a-f0-9]{64}$/);
        const ttl = created.expires.getTime() - Date.now();
        expect(ttl).toBeGreaterThan(23.9 * 3600_000);
        expect(ttl).toBeLessThanOrEqual(24 * 3600_000);
    });

    it("never repeats a token", async () => {
        db.verificationToken.create.mockImplementation(
            async ({ data }: { data: object }) => data,
        );
        const a = await generateVerificationToken("a@b.co");
        const b = await generateVerificationToken("a@b.co");
        expect(a.token).not.toBe(b.token);
    });
});

describe("verifyToken", () => {
    it("rejects an unknown token", async () => {
        db.verificationToken.findUnique.mockResolvedValue(null);
        await expect(verifyToken("t")).resolves.toEqual({
            error: "Invalid token!",
        });
    });

    it("rejects an expired token", async () => {
        db.verificationToken.findUnique.mockResolvedValue({
            identifier: "a@b.co",
            token: "t",
            expires: new Date(Date.now() - 1000),
        });
        await expect(verifyToken("t")).resolves.toEqual({
            error: "Token has expired!",
        });
        expect(db.user.updateMany).not.toHaveBeenCalled();
    });

    it("rejects a token whose user is gone", async () => {
        db.verificationToken.findUnique.mockResolvedValue({
            identifier: "a@b.co",
            token: "t",
            expires: new Date(Date.now() + 1000),
        });
        db.user.findUnique.mockResolvedValue(null);
        db.$queryRaw.mockResolvedValue([]);
        await expect(verifyToken("t")).resolves.toEqual({
            error: "User not found!",
        });
    });

    const unused = () => ({
        identifier: "a@b.co",
        token: "t",
        expires: new Date(Date.now() + 1000),
    });
    const used = () => ({ ...unused(), identifier: "verified:a@b.co" });

    it("verifies the email and marks the token used", async () => {
        db.verificationToken.findUnique.mockResolvedValue(unused());
        db.verificationToken.updateMany.mockResolvedValue({ count: 1 });
        db.user.findUnique.mockResolvedValue({ id: "u1", email: "a@b.co" });
        db.user.updateMany.mockResolvedValue({ count: 1 });

        await expect(verifyToken("t")).resolves.toEqual({
            success: "Email verified successfully!",
        });
        // Only if nobody used or replaced it since.
        expect(db.verificationToken.updateMany).toHaveBeenCalledWith({
            where: { token: "t", identifier: "a@b.co" },
            data: { identifier: "verified:a@b.co" },
        });
    });

    it.each([
        ["removes", "unverified", 1],
        ["keeps", "already verified", 0],
    ])("%s what an %s account had", async (_what, _state, count) => {
        db.verificationToken.findUnique.mockResolvedValue(unused());
        db.verificationToken.updateMany.mockResolvedValue({ count: 1 });
        db.user.findUnique.mockResolvedValue({ id: "u1", email: "a@b.co" });
        db.user.updateMany.mockResolvedValue({ count });

        await expect(verifyToken("t")).resolves.toHaveProperty("success");
        // Matches unverified accounts only, and leaves the password.
        expect(db.user.updateMany.mock.calls).toEqual([
            [
                {
                    where: { id: "u1", email: "a@b.co", emailVerified: null },
                    data: {
                        emailVerified: expect.any(Date),
                        sessionVersion: { increment: 1 },
                    },
                },
            ],
        ]);
        for (const { deleteMany } of [db.account, db.pushSubscription]) {
            expect(deleteMany.mock.calls).toEqual(
                count ? [[{ where: { userId: "u1" } }]] : [],
            );
        }
    });

    const writesNothing = () => {
        expect(db.verificationToken.updateMany).not.toHaveBeenCalled();
        expect(db.user.updateMany).not.toHaveBeenCalled();
    };

    it("says a used link's address is verified, and changes nothing", async () => {
        db.verificationToken.findUnique.mockResolvedValue(used());
        db.user.findUnique.mockResolvedValue({
            id: "u1",
            emailVerified: new Date(),
        });
        await expect(verifyToken("t")).resolves.toEqual({
            success: "Your email address is already verified.",
        });
        expect(db.user.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { email: "a@b.co" } }),
        );
        writesNothing();
    });

    it.each([
        ["nobody has the address any more", null],
        ["its new account is unverified", { id: "u2", emailVerified: null }],
    ])("refuses a used link when %s", async (_when, user) => {
        db.verificationToken.findUnique.mockResolvedValue(used());
        db.user.findUnique.mockResolvedValue(user);
        db.$queryRaw.mockResolvedValue([]);
        await expect(verifyToken("t")).resolves.toEqual({
            error: "Invalid token!",
        });
        writesNothing();
    });

    it.each([
        ["was used", used(), { success: expect.stringContaining("already") }],
        ["was replaced", null, { error: "Invalid token!" }],
    ])(
        "does not throw when the link %s meanwhile",
        async (_what, now, result) => {
            db.verificationToken.findUnique
                .mockResolvedValueOnce(unused())
                .mockResolvedValueOnce(now);
            db.verificationToken.updateMany.mockResolvedValue({ count: 0 });
            db.user.findUnique.mockResolvedValue({
                id: "u1",
                email: "a@b.co",
                emailVerified: new Date(),
            });
            await expect(verifyToken("t")).resolves.toEqual(result);
            expect(db.user.updateMany).not.toHaveBeenCalled();
        },
    );
});
