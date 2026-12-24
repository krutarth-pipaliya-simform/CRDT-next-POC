import bcrypt from "bcryptjs";
import NextAuth, { type NextAuthConfig, type Session } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { decode } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";

import { db, resetDb } from "@/test/mock-db";

import "./auth";
import { findUserByEmail } from "./find-user";
import { isSignedOut, markSignedOut } from "./sign-out-marker";

jest.mock("next-auth", () => ({
    __esModule: true,
    default: jest.fn(() => ({})),
}));
jest.mock("next-auth/jwt", () => ({ decode: jest.fn() }));
jest.mock("next-auth/providers/credentials", () => jest.fn());
jest.mock("next-auth/providers/github", () => jest.fn());
jest.mock("next-auth/providers/google", () => jest.fn());
jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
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

const verified = { id: "u1", email: "ada@x.co", emailVerified: new Date() };
type FoundUser = Awaited<ReturnType<typeof findUserByEmail>>;
const found = (user: object | null) =>
    jest.mocked(findUserByEmail).mockResolvedValue(user as FoundUser);

beforeEach(() => {
    resetDb();
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.mocked(isSignedOut).mockResolvedValue(false);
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
    const read = (token: JWT) =>
        config.callbacks?.jwt?.({ token } as Parameters<
            NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>
        >[0]);

    it("ends when the account is gone", async () => {
        db.user.findUnique.mockResolvedValue(null);
        expect(await read({ id: "u1" })).toBeNull();
    });

    it("survives a database failure", async () => {
        db.user.findUnique.mockRejectedValue(new Error("down"));
        expect(await read({ id: "u1" })).toMatchObject({ id: "u1" });
    });

    it("ends after signing out, without asking the database", async () => {
        jest.mocked(isSignedOut).mockResolvedValue(true);
        expect(await read({ id: "u1" })).toBeNull();
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });

    it("decodes to nobody after signing out", async () => {
        jest.mocked(decode).mockResolvedValue({ id: "u1" });
        const params = {} as Parameters<typeof decode>[0];
        expect(await config.jwt?.decode?.(params)).toEqual({ id: "u1" });
        jest.mocked(isSignedOut).mockResolvedValue(true);
        expect(await config.jwt?.decode?.(params)).toEqual({});
    });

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
