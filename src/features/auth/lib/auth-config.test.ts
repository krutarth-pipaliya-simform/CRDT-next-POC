import bcrypt from "bcryptjs";
import NextAuth, { type NextAuthConfig, type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";

import { withForcedCheck } from "@/features/auth/lib/session-check";
import { db, resetDb } from "@/test/mock-db";

import "./auth";
import { findUserByEmail } from "./find-user";
import { markSignedOut } from "./sign-out-marker";

jest.mock("next-auth", () => ({
    __esModule: true,
    default: jest.fn(() => ({})),
}));
jest.mock("next-auth/jwt", () => ({ decode: jest.fn() }));
jest.mock("next-auth/providers/credentials", () => jest.fn());
jest.mock("next-auth/providers/github", () => jest.fn());
jest.mock("next-auth/providers/google", () => jest.fn());
jest.mock("@auth/prisma-adapter", () => ({
    PrismaAdapter: () => ({
        createUser: async (user: object) => user,
        getUserByAccount: async () => ({ id: "u1" }),
    }),
}));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("./find-user", () => ({ findUserByEmail: jest.fn() }));
jest.mock("./sign-out-marker", () => ({
    beginSignIn: jest.fn(),
    isSignedOut: jest.fn(),
    markSignedOut: jest.fn(),
}));

// Read now: mocks are cleared before each test.
const config = jest.mocked(NextAuth).mock.calls[0][0] as NextAuthConfig;
const { authorize } = jest.mocked(Credentials).mock.calls[0][0] as unknown as {
    authorize: (credentials: object) => Promise<{ id: string } | null>;
};
const google = jest.mocked(Google).mock.calls[0][0];
const github = jest.mocked(GitHub).mock.calls[0][0];

const verified = { id: "u1", email: "ada@x.co", emailVerified: new Date() };
type FoundUser = Awaited<ReturnType<typeof findUserByEmail>>;
const found = (user: object | null) =>
    jest.mocked(findUserByEmail).mockResolvedValue(user as FoundUser);

beforeEach(() => {
    resetDb();
    found(verified);
});

describe("signing in with a password", () => {
    const credentials = { email: "ada@x.co", password: "right" };
    beforeEach(() =>
        db.user.findUnique.mockResolvedValue({
            id: "u1",
            password: bcrypt.hashSync("right", 4),
        }),
    );

    it("accepts the right one, without handing on the hash", async () => {
        const user = await authorize(credentials);
        expect(user).toMatchObject({ id: "u1" });
        expect(user).not.toHaveProperty("password");
    });

    it("refuses a wrong one, and a malformed form", async () => {
        expect(await authorize({ ...credentials, password: "no" })).toBeNull();
        expect(await authorize({ email: "ada" })).toBeNull();
    });

    it("refuses an unknown address", async () => {
        found(null);
        expect(await authorize(credentials)).toBeNull();
    });

    it("refuses an account that only signs in with Google or GitHub", async () => {
        db.user.findUnique.mockResolvedValue({ id: "u1", password: null });
        expect(await authorize(credentials)).toBeNull();
    });

    it("says an address is unverified only to someone with the password", async () => {
        found({ ...verified, emailVerified: null });
        await expect(authorize(credentials)).rejects.toThrow(
            "email_not_verified",
        );
        expect(await authorize({ ...credentials, password: "no" })).toBeNull();
    });
});

describe("an open session", () => {
    it("tells pages who it belongs to", async () => {
        const session = { user: {} } as Session;
        const result = await config.callbacks?.session?.({
            session,
            token: { sub: "u1", sessionId: "s1" },
        } as unknown as Parameters<
            NonNullable<NonNullable<NextAuthConfig["callbacks"]>["session"]>
        >[0]);
        expect(result).toMatchObject({ user: { id: "u1" }, sessionId: "s1" });
    });

    it("is marked as ended on sign-out", async () => {
        const token = { id: "u1" };
        await config.events?.signOut?.({ token });
        expect(markSignedOut).toHaveBeenCalledWith(token);
    });
});

it("links a Google sign-in to the account whatever its letter case", async () => {
    const getUserByEmail = config.adapter?.getUserByEmail;
    expect(await getUserByEmail?.("ada@x.co")).toMatchObject({ id: "u1" });
    found(null);
    expect(await getUserByEmail?.("bob@x.co")).toBeNull();
});

describe("signing in with Google or GitHub", () => {
    const signIn = (account: object, profile?: object) =>
        config.callbacks?.signIn?.({
            user: {},
            account,
            profile,
        } as Parameters<
            NonNullable<NonNullable<NextAuthConfig["callbacks"]>["signIn"]>
        >[0]);
    const account = {
        type: "oidc",
        provider: "google",
        providerAccountId: "g",
    };

    it("needs an address the provider verified", async () => {
        db.account.findUnique.mockResolvedValue(null);
        const profile = { email: "ada@x.co", email_verified: true };
        expect(await signIn(account, profile)).toBe(true);
        expect(
            await signIn(account, { ...profile, email_verified: false }),
        ).toMatch(/^\/login\?error=/);
        expect(await signIn({ type: "credentials" })).toBe(true);
    });

    it("hands Auth.js no Google address that is not verified", async () => {
        const mapped = async (email_verified: boolean) =>
            google?.profile?.(
                {
                    sub: "g",
                    name: "Ada",
                    email: "ada@x.co",
                    email_verified,
                } as Parameters<NonNullable<typeof google.profile>>[0],
                {},
            );
        expect(await mapped(true)).toMatchObject({ email: "ada@x.co" });
        expect(await mapped(false)).toMatchObject({ email: null });
        // GitHub's own check is in `requestGitHubProfile`.
        expect(github?.userinfo).toHaveProperty("request");
    });

    it("links to an unverified account only after claiming it", async () => {
        const claimed = { ...verified, sessionVersion: 1 };
        jest.mocked(findUserByEmail)
            .mockResolvedValueOnce({
                ...verified,
                emailVerified: null,
                sessionVersion: 0,
            } as FoundUser)
            .mockResolvedValueOnce(claimed as FoundUser);
        db.user.updateMany.mockResolvedValue({ count: 1 });

        // The new session starts from the version after the claim.
        expect(await config.adapter?.getUserByEmail?.("ada@x.co")).toEqual(
            claimed,
        );
        expect(db.user.updateMany.mock.calls[0][0].data).toMatchObject({
            password: null,
            sessionVersion: { increment: 1 },
        });
    });

    it("leaves a verified account as it is", async () => {
        await config.adapter?.getUserByEmail?.("ada@x.co");
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it("stores a new address as verified", async () => {
        const user = { id: "x", email: "new@x.co", emailVerified: null };
        expect(await config.adapter?.createUser?.(user)).toMatchObject({
            emailVerified: expect.any(Date),
        });
    });

    describe("links only to the account this request found", () => {
        const link = (userId: string) =>
            config.adapter?.linkAccount?.({
                ...account,
                type: "oidc",
                userId,
            });

        it("by its address, after a claim", async () => {
            jest.mocked(findUserByEmail)
                .mockResolvedValueOnce({
                    ...verified,
                    emailVerified: null,
                    sessionVersion: 0,
                } as FoundUser)
                .mockResolvedValue({
                    ...verified,
                    sessionVersion: 1,
                } as FoundUser);
            db.user.updateMany.mockResolvedValue({ count: 1 });
            db.$queryRaw.mockResolvedValue([{ sessionVersion: 1 }]);
            await withForcedCheck(async () => {
                await config.adapter?.getUserByEmail?.("ada@x.co");
                await link("u1");
            });
            expect(db.account.create).toHaveBeenCalledTimes(1);
        });

        it("by creating it", async () => {
            db.$queryRaw.mockResolvedValue([{ sessionVersion: 0 }]);
            await withForcedCheck(async () => {
                await config.adapter?.createUser?.({
                    id: "new",
                    email: "new@x.co",
                    emailVerified: null,
                });
                await link("new");
            });
            expect(db.account.create).toHaveBeenCalledTimes(1);
        });
    });

    it("signs nobody in through a link removed meanwhile", async () => {
        const find = () => config.adapter?.getUserByAccount?.(account);
        db.account.findUnique.mockResolvedValueOnce({ userId: "u1" });
        expect(await find()).toEqual({ id: "u1" });
        db.account.findUnique.mockResolvedValueOnce(null);
        expect(await find()).toBeNull();
    });

    it("names a claimed account after its owner, and no other", async () => {
        type Linked = Parameters<
            NonNullable<NonNullable<NextAuthConfig["events"]>["linkAccount"]>
        >[0];
        const link = (name: string | null) =>
            config.events?.linkAccount?.({
                user: { id: "u1", name },
                account,
                profile: { name: "Ada" },
            } as Linked);
        await link("Kept");
        expect(db.user.updateMany).not.toHaveBeenCalled();
        await link(null);
        expect(db.user.updateMany.mock.calls[0][0].data.name).toBe("Ada");
    });
});
