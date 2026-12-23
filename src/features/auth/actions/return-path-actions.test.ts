import { loginAction } from "@/features/auth/actions/login";
import { registerAction } from "@/features/auth/actions/register";
import { resendVerificationAction } from "@/features/auth/actions/resend-verification";
import { sendVerificationEmail } from "@/features/auth/lib/email";
import { signIn } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

// next-auth ships ES modules only.
jest.mock("next-auth", () => ({ AuthError: class extends Error {} }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/email", () => ({
    sendVerificationEmail: jest.fn(),
}));
jest.mock("@/features/auth/lib/tokens", () => ({
    generateVerificationToken: jest.fn(async (identifier: string) => ({
        identifier,
        token: "tok",
    })),
}));
jest.mock("@/lib/url", () => ({ getAppUrl: async () => "https://app.test" }));
jest.mock("bcryptjs", () => ({
    __esModule: true,
    default: { hash: async () => "hashed" },
}));

const BACK = "/invite/abc";
const EVIL = ["//evil.example", "/\\evil.example", "javascript:alert(1)"];

function form(callbackUrl: string) {
    const data = new FormData();
    data.set("name", "Ada");
    data.set("email", "ada@x.co");
    data.set("password", "password123");
    data.set("callbackUrl", callbackUrl);
    return data;
}

beforeEach(() => {
    resetDb();
    db.user.findUnique.mockResolvedValue(null);
    db.user.findMany.mockResolvedValue([]);
});

describe("the return path through sign-up and sign-in", () => {
    it("signs in to the return path", async () => {
        await loginAction(null, form(BACK));
        expect(signIn).toHaveBeenCalledWith(
            "credentials",
            expect.objectContaining({ redirectTo: BACK }),
        );
    });

    it("checks a workspace address once it is known who signed in", async () => {
        const board = "/cmabcdefghij0123456789xyz/tasks";
        await loginAction(null, form(board));
        expect(signIn).toHaveBeenCalledWith(
            "credentials",
            expect.objectContaining({
                redirectTo: `/continue?callbackUrl=${encodeURIComponent(board)}`,
            }),
        );
    });

    it.each(EVIL)("signs in to the dashboard instead of %s", async (evil) => {
        await loginAction(null, form(evil));
        expect(signIn).toHaveBeenCalledWith(
            "credentials",
            expect.objectContaining({ redirectTo: "/dashboard" }),
        );
    });

    it("puts it in the verification link after registering", async () => {
        await expect(registerAction(null, form(BACK))).resolves.toMatchObject({
            success: true,
            verifyUrl:
                "https://app.test/verify-email?token=tok&callbackUrl=%2Finvite%2Fabc",
        });
        expect(sendVerificationEmail).toHaveBeenCalledWith(
            "ada@x.co",
            "tok",
            "https://app.test",
            BACK,
        );
    });

    it.each(EVIL)("leaves %s out of the verification link", async (evil) => {
        await expect(registerAction(null, form(evil))).resolves.toMatchObject({
            verifyUrl: "https://app.test/verify-email?token=tok",
        });
    });

    it("puts it in a resent link", async () => {
        const user = { id: "u1", email: "ada@x.co", emailVerified: null };
        db.user.findUnique.mockResolvedValue(user);
        db.verificationToken.findFirst.mockResolvedValue(null);
        await expect(
            resendVerificationAction("ada@x.co", BACK),
        ).resolves.toMatchObject({
            verifyUrl:
                "https://app.test/verify-email?token=tok&callbackUrl=%2Finvite%2Fabc",
        });
    });
});
