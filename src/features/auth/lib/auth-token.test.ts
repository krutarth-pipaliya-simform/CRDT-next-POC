import bcrypt from "bcryptjs";
import NextAuth, { type NextAuthConfig } from "next-auth";
import { decode } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";

import { db, resetDb } from "@/test/mock-db";

import { isSignedOut } from "./sign-out-marker";

import "./auth";

jest.mock("next-auth", () => ({
    __esModule: true,
    default: jest.fn(() => ({})),
}));
jest.mock("next-auth/jwt", () => ({ decode: jest.fn() }));
jest.mock("next-auth/providers/credentials", () => jest.fn());
jest.mock("next-auth/providers/github", () => jest.fn());
jest.mock("next-auth/providers/google", () => jest.fn());
jest.mock("next/headers", () => ({ cookies: jest.fn() }));
jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("./sign-out-marker", () => ({
    beginSignIn: jest.fn().mockResolvedValue(123),
    isSignedOut: jest.fn(),
    markSignedOut: jest.fn(),
}));

// Read now: mocks are cleared before each test.
const config = jest.mocked(NextAuth).mock.calls[0][0] as NextAuthConfig;
const { authorize } = jest.mocked(Credentials).mock.calls[0][0];
type JwtParams = Parameters<
    NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>
>[0];
const jwt = (params: Partial<JwtParams>) =>
    config.callbacks?.jwt?.({ token: {}, ...params } as JwtParams);

const SALT = "authjs.session-token";
const read = (token: string) =>
    config.jwt?.decode?.({ token, salt: SALT, secret: "s" });

/** What each cookie value decodes to, and the cookies this request has now. */
function sessions(
    tokens: Record<string, object>,
    jar: { name: string; value: string }[] = [],
) {
    jest.mocked(decode).mockImplementation(
        async ({ token }) => tokens[token ?? ""] ?? null,
    );
    jest.mocked(cookies).mockResolvedValue({
        getAll: () => jar,
    } as unknown as Awaited<ReturnType<typeof cookies>>);
}

beforeEach(() => {
    resetDb();
    jest.mocked(isSignedOut).mockResolvedValue(false);
    db.user.findUnique.mockResolvedValue({ sessionVersion: 1 });
});

// Sign-out needs the start time, and the service worker needs the id.
it("gives a new sign-in its start time, its own id and its version", async () => {
    const token = await jwt({
        token: { sub: "u1" },
        user: { id: "u1", sessionVersion: 4 },
    });
    expect(token).toMatchObject({
        id: "u1",
        signedInAt: 123,
        sessionVersion: 4,
    });
    expect(token?.sessionId).toEqual(expect.any(String));
});

it("takes the version from the same read as the password hash", async () => {
    // The account lookup comes first; a password change lands in between.
    db.user.findUnique
        .mockResolvedValueOnce({
            id: "u1",
            email: "a@b.co",
            emailVerified: new Date(),
            sessionVersion: 1,
        })
        .mockResolvedValueOnce({
            password: bcrypt.hashSync("password123", 4),
            sessionVersion: 2,
        });
    const user = await authorize?.(
        { email: "a@b.co", password: "password123" },
        new Request("http://app.test"),
    );
    expect(user).toMatchObject({ id: "u1", sessionVersion: 2 });
    expect(user).not.toHaveProperty("password");
});

it("takes nothing from an update the browser asks for", async () => {
    const token = { id: "u1", sessionVersion: 0, userCheckedAt: 5 };
    await expect(
        jwt({
            token: { ...token },
            trigger: "update",
            session: { sessionVersion: 9, userCheckedAt: 9 },
        }),
    ).resolves.toEqual(token);
});

it("reads a session as nobody's once a new password ended it", async () => {
    sessions({ old: { sub: "u1", sessionVersion: 0 } }, [
        { name: SALT, value: "old" },
    ]);
    // Auth.js would link an OAuth account to whoever this names.
    await expect(read("old")).resolves.toEqual({});
    await expect(jwt({ token: {} })).resolves.toBeNull();
});

it("reads a signed-out session as nobody's", async () => {
    sessions({ old: { sub: "u1", sessionVersion: 1 } });
    jest.mocked(isSignedOut).mockResolvedValue(true);
    await expect(read("old")).resolves.toEqual({});
});

it("follows a session this same request renewed", async () => {
    sessions(
        {
            old: { sub: "u1", sessionVersion: 0 },
            new: { sub: "u1", sessionVersion: 1 },
        },
        // Auth.js splits a long cookie into numbered parts.
        [
            { name: `${SALT}.1`, value: "ew" },
            { name: "other", value: "x" },
            { name: `${SALT}.0`, value: "n" },
        ],
    );
    await expect(read("old")).resolves.toMatchObject({ sessionVersion: 1 });
});
