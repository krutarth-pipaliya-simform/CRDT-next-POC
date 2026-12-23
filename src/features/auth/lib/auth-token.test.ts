import NextAuth, { type NextAuthConfig } from "next-auth";

import "./auth";

jest.mock("next-auth", () => ({
    __esModule: true,
    default: jest.fn(() => ({})),
}));
jest.mock("next-auth/jwt", () => ({ decode: jest.fn() }));
jest.mock("next-auth/providers/credentials", () => jest.fn());
jest.mock("next-auth/providers/github", () => jest.fn());
jest.mock("next-auth/providers/google", () => jest.fn());
jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
jest.mock("@/lib/db", () => ({ db: {} }));
jest.mock("./sign-out-marker", () => ({
    beginSignIn: jest.fn().mockResolvedValue(123),
    isSignedOut: jest.fn().mockResolvedValue(false),
    markSignedOut: jest.fn(),
}));

// Read now: mocks are cleared before each test.
const config = jest.mocked(NextAuth).mock.calls[0][0] as NextAuthConfig;

// Sign-out needs the start time, and the service worker needs the id.
it("gives a new sign-in both its start time and its own id", async () => {
    const token = await config.callbacks?.jwt?.({
        token: { sub: "u1" },
        user: { id: "u1" },
        account: null,
    });
    expect(token).toMatchObject({ id: "u1", signedInAt: 123 });
    expect(token?.sessionId).toEqual(expect.any(String));
});
