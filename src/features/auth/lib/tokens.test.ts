import bcrypt from "bcryptjs";

import {
    generateVerificationToken,
    getVerificationLink,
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

const PASSWORD = "password-1";
const HASH = bcrypt.hashSync(PASSWORD, 4);

const unused = (inMs = 60_000) => ({
    identifier: "a@b.co",
    token: "t",
    expires: new Date(Date.now() + inMs),
});
const used = () => ({ ...unused(), identifier: "verified:a@b.co" });
const account = (fields: object = {}) => ({
    id: "u1",
    email: "a@b.co",
    emailVerified: null,
    password: HASH,
    ...fields,
});

function arrange(link: object | null, user: object | null) {
    db.verificationToken.findUnique.mockResolvedValue(link);
    db.user.findUnique.mockResolvedValue(user);
    db.$queryRaw.mockResolvedValue([]);
    db.verificationToken.updateMany.mockResolvedValue({ count: 1 });
    db.user.updateMany.mockResolvedValue({ count: 1 });
}

function expectNoWrites() {
    expect(db.verificationToken.updateMany).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.account.deleteMany).not.toHaveBeenCalled();
    expect(db.pushSubscription.deleteMany).not.toHaveBeenCalled();
}

const verified = { emailVerified: new Date() };

describe.each([
    ["an unknown link", null, account(), "invalid"],
    ["a link whose user is gone", unused(), null, "invalid"],
    ["an expired link", unused(-1000), account(), "expired"],
    ["no password", unused(), account({ password: null }), "passwordless"],
    ["neither", unused(-1000), account({ password: null }), "passwordless"],
    ["a used link, gone user", used(), null, "invalid"],
    ["a used link, new account", used(), account(), "invalid"],
    ["a used link", used(), account(verified), "verified"],
    ["a verified account", unused(), account(verified), "verified"],
    ["an expired link, verified", unused(-1), account(verified), "verified"],
])("with %s", (_what, link, user, status) => {
    beforeEach(() => arrange(link, user));

    it(`is ${status}, and writes nothing`, async () => {
        await expect(getVerificationLink("t")).resolves.toEqual({ status });
        await expect(verifyToken("t", PASSWORD)).resolves.toEqual(
            status === "verified"
                ? { success: true }
                : { success: false, reason: status },
        );
        expectNoWrites();
    });
});

describe("with a link that works", () => {
    beforeEach(() => arrange(unused(), account()));

    it("changes nothing when it is only opened", async () => {
        await expect(getVerificationLink("t")).resolves.toEqual({
            status: "valid",
            email: "a@b.co",
        });
        expectNoWrites();
    });

    it("changes nothing for a wrong password", async () => {
        await expect(verifyToken("t", "password-2")).resolves.toEqual({
            success: false,
            reason: "wrong-password",
        });
        expectNoWrites();
    });

    it("verifies the address and removes earlier access", async () => {
        await expect(verifyToken("t", PASSWORD)).resolves.toEqual({
            success: true,
        });
        // Only if nobody used or replaced it since.
        expect(db.verificationToken.updateMany).toHaveBeenCalledWith({
            where: { token: "t", identifier: "a@b.co" },
            data: { identifier: "verified:a@b.co" },
        });
        // Only with the password that was checked, which stays.
        expect(db.user.updateMany.mock.calls).toEqual([
            [
                {
                    where: {
                        id: "u1",
                        email: "a@b.co",
                        emailVerified: null,
                        password: HASH,
                    },
                    data: {
                        emailVerified: expect.any(Date),
                        sessionVersion: { increment: 1 },
                    },
                },
            ],
        ]);
        for (const { deleteMany } of [db.account, db.pushSubscription]) {
            expect(deleteMany.mock.calls).toEqual([
                [{ where: { userId: "u1" } }],
            ]);
        }
    });

    it.each([
        ["was used", 0, used(), account(verified), { success: true }],
        ["was replaced", 0, null, account(), { reason: "invalid" }],
        ["has another password", 1, unused(), account(), { reason: "changed" }],
    ])(
        "keeps earlier access when it %s meanwhile",
        async (_what, claimed, link, user, result) => {
            db.verificationToken.updateMany.mockImplementation(async () => {
                db.verificationToken.findUnique.mockResolvedValue(link);
                db.user.findUnique.mockResolvedValue(user);
                return { count: claimed };
            });
            db.user.updateMany.mockResolvedValue({ count: 0 });
            await expect(verifyToken("t", PASSWORD)).resolves.toMatchObject(
                result,
            );
            expect(db.account.deleteMany).not.toHaveBeenCalled();
            // Rolled back, so that the link is not used up.
            const [transaction] = db.$transaction.mock.results;
            await expect(transaction?.value).rejects.toThrow();
        },
    );

    it("passes a failed query on", async () => {
        db.user.updateMany.mockRejectedValue(new Error("down"));
        await expect(verifyToken("t", PASSWORD)).rejects.toThrow("down");
    });
});
