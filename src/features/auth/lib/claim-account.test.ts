import {
    admitProviderSignIn,
    claimUnverifiedAccount,
    fillProfile,
} from "@/features/auth/lib/claim-account";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

const google = { provider: "google", providerAccountId: "g1" };
const unverified = {
    id: "u1",
    email: "ada@x.co",
    emailVerified: null,
    sessionVersion: 3,
};
const proven = { email: "Ada@x.co", email_verified: true };

beforeEach(() => {
    resetDb();
    db.user.updateMany.mockResolvedValue({ count: 1 });
});

describe("claimUnverifiedAccount", () => {
    it("removes the password, sessions, links and other sign-ins", async () => {
        await claimUnverifiedAccount(unverified, google);

        expect(db.$transaction).toHaveBeenCalledTimes(1);
        expect(db.user.updateMany.mock.calls[0][0]).toEqual({
            where: {
                id: "u1",
                email: "ada@x.co",
                // A reset fails both; a password changed by a session does not.
                OR: [{ sessionVersion: 3 }, { emailVerified: null }],
            },
            data: {
                emailVerified: expect.any(Date),
                password: null,
                sessionVersion: { increment: 1 },
            },
        });
        expect(
            db.verificationToken.deleteMany.mock.calls.map(
                ([{ where }]) => where.identifier,
            ),
        ).toEqual(["password-reset:ada@x.co", "ada@x.co"]);
        expect(db.account.deleteMany).toHaveBeenCalledWith({
            where: { userId: "u1", NOT: google },
        });
        expect(db.pushSubscription.deleteMany).toHaveBeenCalledWith({
            where: { userId: "u1" },
        });
    });

    it("clears the name only of an account nobody signed in to", async () => {
        await claimUnverifiedAccount(unverified);
        expect(db.user.updateMany.mock.calls[1][0]).toEqual({
            where: { id: "u1", accounts: { none: {} } },
            data: { name: null, image: null },
        });
    });

    it("leaves an account that got a new password meanwhile", async () => {
        db.user.updateMany.mockResolvedValue({ count: 0 });
        await claimUnverifiedAccount(unverified);
        expect(db.user.updateMany).toHaveBeenCalledTimes(1);
        expect(db.account.deleteMany).not.toHaveBeenCalled();
    });
});

it("fills in a name only where there is none", async () => {
    await fillProfile("u1", { name: "Ada", image: "https://x.co/a.png" });
    expect(db.user.updateMany).toHaveBeenCalledWith({
        where: { id: "u1", name: null },
        data: { name: "Ada", image: "https://x.co/a.png" },
    });
});

describe("admitProviderSignIn", () => {
    const linkedTo = (user: object | null) =>
        db.account.findUnique.mockResolvedValue(user && { user });

    it("lets a new sign-in through only with a verified address", async () => {
        linkedTo(null);
        expect(await admitProviderSignIn(google, proven)).toBe(true);
        for (const profile of [
            { email: "ada@x.co", email_verified: false },
            { email: "ada@x.co" },
            { email: null, email_verified: true },
            undefined,
        ]) {
            expect(await admitProviderSignIn(google, profile)).toBe(
                "/login?error=unverified-provider-email",
            );
        }
    });

    it("says so when the provider could not be asked", async () => {
        linkedTo(null);
        expect(
            await admitProviderSignIn(google, {
                email: null,
                email_verified: false,
                email_unavailable: true,
            }),
        ).toBe("/login?error=provider-email-unavailable");
    });

    it("claims an account that was linked while still unverified", async () => {
        linkedTo(unverified);
        expect(await admitProviderSignIn(google, proven)).toBe(true);
        expect(db.user.updateMany.mock.calls[0][0].data.password).toBeNull();
        expect(db.account.deleteMany).toHaveBeenCalledWith({
            where: { userId: "u1", NOT: google },
        });
    });

    it.each([
        ["verified", { ...unverified, emailVerified: new Date() }, proven],
        ["for another address", { ...unverified, email: "b@x.co" }, proven],
        ["not proven", unverified, { ...proven, email_verified: false }],
    ])("changes nothing on a linked account %s", async (_, user, profile) => {
        linkedTo(user);
        expect(await admitProviderSignIn(google, profile)).toBe(true);
        expect(db.$transaction).not.toHaveBeenCalled();
    });
});
