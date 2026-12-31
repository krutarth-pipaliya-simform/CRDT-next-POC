import bcrypt from "bcryptjs";

import { logoutAction } from "@/features/auth/actions/logout";
import { registerAction } from "@/features/auth/actions/register";
import { requestPasswordResetAction } from "@/features/auth/actions/request-password-reset";
import { resendVerificationAction } from "@/features/auth/actions/resend-verification";
import { resetPasswordAction } from "@/features/auth/actions/reset-password";
import {
    sendPasswordResetEmail,
    sendVerificationEmail,
} from "@/features/auth/lib/email";
import {
    consumePasswordResetToken,
    createPasswordResetToken,
    discardPasswordResetToken,
} from "@/features/auth/lib/password-reset-tokens";
import { formData } from "@/test/form-data";
import { signOut } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";
import { prismaError } from "@/test/prisma-error";

// next-auth ships ES modules only.
jest.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/url", () => ({ getAppUrl: async () => "https://app.test" }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/email", () => ({
    sendVerificationEmail: jest.fn(),
    sendPasswordResetEmail: jest.fn(),
}));
jest.mock("@/features/auth/lib/password-reset-tokens", () => ({
    createPasswordResetToken: jest.fn(),
    discardPasswordResetToken: jest.fn(),
    consumePasswordResetToken: jest.fn(),
}));
// The cheapest real hash, so the tests stay fast.
jest.mock("bcryptjs", () => {
    const actual = jest.requireActual("bcryptjs");
    return {
        __esModule: true,
        default: { ...actual, hash: (text: string) => actual.hash(text, 4) },
    };
});

beforeEach(() => {
    resetDb();
    jest.mocked(sendVerificationEmail).mockReset();
    jest.mocked(sendPasswordResetEmail).mockReset();
    db.user.findUnique.mockResolvedValue(null);
    db.$queryRaw.mockResolvedValue([]);
    db.verificationToken.create.mockImplementation(async ({ data }) => data);
});

function account(overrides: object = {}) {
    db.user.findUnique.mockResolvedValue({
        id: "u1",
        email: "ada@x.co",
        emailVerified: null,
        ...overrides,
    });
}

it("logs out to the login page", async () => {
    await logoutAction();
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login" });
});

describe("registerAction", () => {
    const register = () =>
        registerAction(
            null,
            formData({ name: "Ada", email: "ada@x.co", password: "12345678" }),
        );

    it("stores a hash, never the password", async () => {
        expect((await register()).success).toBe(true);
        const { data } = db.user.create.mock.calls[0][0];
        expect(data).toEqual({
            name: "Ada",
            email: "ada@x.co",
            password: expect.any(String),
            role: "MEMBER",
        });
        expect(JSON.stringify(data)).not.toContain("12345678");
        expect(await bcrypt.compare("12345678", data.password)).toBe(true);
    });

    it("emails the new address the token that was stored", async () => {
        await register();
        const { data } = db.verificationToken.create.mock.calls[0][0];
        expect(data.identifier).toBe("ada@x.co");
        const [to, token, appUrl] = jest.mocked(sendVerificationEmail).mock
            .calls[0];
        expect([to, token, appUrl]).toEqual([
            "ada@x.co",
            data.token,
            "https://app.test",
        ]);
    });

    it("says the address is taken when someone else got it first", async () => {
        db.user.create.mockRejectedValue(prismaError("P2002"));
        expect(await register()).toMatchObject({
            error: "Email already in use",
            field: "email",
        });
        expect(sendVerificationEmail).not.toHaveBeenCalled();
    });

    it("points at the resend when the account exists but the email failed", async () => {
        jest.mocked(sendVerificationEmail).mockRejectedValue(new Error("smtp"));
        expect(await register()).toMatchObject({
            success: false,
            error: expect.stringContaining("Log in to resend it"),
        });
    });

    it("reports a database failure without its details", async () => {
        db.user.create.mockRejectedValue(new Error("connect ECONNREFUSED"));
        expect(await register()).toMatchObject({
            error: "An unexpected error occurred",
            field: null,
        });
    });
});

describe("resendVerificationAction", () => {
    beforeEach(() => jest.useFakeTimers({ now: new Date("2026-05-01") }));
    afterEach(() => jest.useRealTimers());

    const DAY = 24 * 60 * 60 * 1000;
    const sentAgo = (ms: number) =>
        db.verificationToken.findFirst.mockResolvedValue({
            expires: new Date(Date.now() + DAY - ms),
        });

    it.each([
        ["an unknown address", null, "User not found"],
        [
            "a verified address",
            { emailVerified: new Date() },
            "Email already verified",
        ],
    ])("sends nothing to %s", async (_who, user, error) => {
        if (user) account(user);
        expect(await resendVerificationAction("ada@x.co")).toEqual({ error });
        expect(sendVerificationEmail).not.toHaveBeenCalled();
    });

    it("does not look up something that is not an address", async () => {
        expect((await resendVerificationAction("ada")).error).toBe(
            "User not found",
        );
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });

    it("sends at most one email a minute", async () => {
        account();
        sentAgo(59_000);
        expect((await resendVerificationAction("ada@x.co")).error).toContain(
            "wait 60 seconds",
        );
        expect(db.verificationToken.findFirst).toHaveBeenCalledWith({
            where: { identifier: "ada@x.co" },
        });
        expect(sendVerificationEmail).not.toHaveBeenCalled();

        sentAgo(60_000);
        expect((await resendVerificationAction("ada@x.co")).success).toBe(true);
        expect(sendVerificationEmail).toHaveBeenCalledTimes(1);
    });

    it("emails the account's own address a fresh stored token", async () => {
        account({ email: "Ada@x.co" });
        db.verificationToken.findFirst.mockResolvedValue(null);
        await resendVerificationAction("ada@x.co");
        const { data } = db.verificationToken.create.mock.calls[0][0];
        expect(data.identifier).toBe("Ada@x.co");
        expect(sendVerificationEmail).toHaveBeenCalledWith(
            "Ada@x.co",
            data.token,
            "https://app.test",
            undefined,
        );
    });

    it("says when the email could not be sent", async () => {
        account();
        db.verificationToken.findFirst.mockResolvedValue(null);
        jest.mocked(sendVerificationEmail).mockRejectedValue(new Error("smtp"));
        expect(await resendVerificationAction("ada@x.co")).toEqual({
            error: "Failed to send verification email",
        });
    });
});

describe("requestPasswordResetAction", () => {
    const request = (email = "ada@x.co") =>
        requestPasswordResetAction(null, formData({ email }));
    const issue = () =>
        jest.mocked(createPasswordResetToken).mockResolvedValue({
            status: "created",
            token: "tok",
        } as Awaited<ReturnType<typeof createPasswordResetToken>>);

    it("emails a link to the account's own address", async () => {
        account({ email: "Ada@x.co" });
        issue();
        await request();
        expect(createPasswordResetToken).toHaveBeenCalledWith("Ada@x.co");
        expect(sendPasswordResetEmail).toHaveBeenCalledWith(
            "Ada@x.co",
            "https://app.test/reset-password?token=tok",
        );
    });

    it("answers the same for no account, a repeat and a failed send", async () => {
        account();
        issue();
        const { message } = (await request()) as { message: string };
        const same = { success: true, message };

        db.user.findUnique.mockResolvedValue(null);
        expect(await request()).toEqual(same);
        expect(createPasswordResetToken).toHaveBeenCalledTimes(1);

        account();
        jest.mocked(sendPasswordResetEmail).mockRejectedValue(new Error("x"));
        expect(await request()).toEqual(same);
        // Taken back, or the retry would be in cooldown and send nothing.
        expect(discardPasswordResetToken).toHaveBeenCalledWith("tok");
        expect(discardPasswordResetToken).toHaveBeenCalledTimes(1);

        jest.mocked(createPasswordResetToken).mockResolvedValue({
            status: "cooldown",
        });
        expect(await request()).toEqual(same);
    });

    it("refuses something that is not an address", async () => {
        expect(await request("ada")).toEqual({
            success: false,
            error: "Invalid email address",
        });
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });
});

describe("resetPasswordAction", () => {
    const token = "a".repeat(64);
    const reset = (values: Record<string, string> = {}) =>
        resetPasswordAction(
            null,
            formData({
                token,
                password: "new-password",
                confirmPassword: "new-password",
                ...values,
            }),
        );

    it("hands over a hash of the new password", async () => {
        jest.mocked(consumePasswordResetToken).mockResolvedValue({
            success: true,
        } as Awaited<ReturnType<typeof consumePasswordResetToken>>);
        expect((await reset()).success).toBe(true);
        const [used, hash] = jest.mocked(consumePasswordResetToken).mock
            .calls[0];
        expect(used).toBe(token);
        expect(await bcrypt.compare("new-password", hash)).toBe(true);
    });

    it.each([
        [{ confirmPassword: "other" }, "Passwords do not match"],
        [{ token: "../../x" }, "Invalid reset link"],
        [{ password: "short" }, "Password must be at least 8 characters"],
    ])("refuses %j", async (values, error) => {
        expect(await reset(values as Record<string, string>)).toEqual({
            success: false,
            error,
        });
        expect(consumePasswordResetToken).not.toHaveBeenCalled();
    });

    it("passes on why a link does not work", async () => {
        const refused = { success: false as const, error: "Link expired" };
        jest.mocked(consumePasswordResetToken).mockResolvedValue(refused);
        expect(await reset()).toEqual(refused);
    });

    it("says when it failed", async () => {
        jest.mocked(consumePasswordResetToken).mockRejectedValue(
            new Error("down"),
        );
        expect(await reset()).toMatchObject({
            error: expect.stringContaining("Try again"),
        });
    });
});
