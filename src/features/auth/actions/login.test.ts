import { AuthError } from "next-auth";

import { loginAction } from "@/features/auth/actions/login";
import { reportError } from "@/lib/report-error";
import { formData } from "@/test/form-data";
import { signIn } from "@/test/mock-auth";

// next-auth ships ES modules only. The parts of its error the action reads.
jest.mock("next-auth", () => ({
    AuthError: class extends Error {
        constructor(
            readonly type: string,
            readonly cause?: { err: Error },
        ) {
            super(type);
        }
    },
}));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

function authError(type: string, err?: Error): AuthError {
    return Reflect.construct(AuthError, [type, err && { err }]);
}

const login = (email = "Ada@x.co") =>
    loginAction(null, formData({ email, password: "password123" }));

beforeEach(() => signIn.mockReset());

it("signs in with what was typed", async () => {
    await expect(login()).resolves.toEqual({ success: true });
    expect(signIn.mock.calls).toEqual([
        [
            "credentials",
            {
                email: "Ada@x.co",
                password: "password123",
                redirectTo: "/dashboard",
            },
        ],
    ]);
});

it("asks for a valid address and keeps what was typed", async () => {
    await expect(login("ada")).resolves.toEqual({
        error: "Invalid email address",
        email: "ada",
    });
    expect(signIn).not.toHaveBeenCalled();
});

it("lets the redirect after a login through", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
        digest: "NEXT_REDIRECT;replace;/dashboard;303;",
    });
    signIn.mockRejectedValue(redirect);
    await expect(login()).rejects.toBe(redirect);
    expect(reportError).not.toHaveBeenCalled();
});

it("does not report a wrong password", async () => {
    signIn.mockRejectedValue(authError("CredentialsSignin"));
    // Not which of the two was wrong.
    await expect(login()).resolves.toEqual({
        error: "Invalid email or password",
        email: "Ada@x.co",
    });
    expect(reportError).not.toHaveBeenCalled();
});

it("does not report an unverified email", async () => {
    signIn.mockRejectedValue(
        authError("CallbackRouteError", new Error("email_not_verified")),
    );
    await expect(login()).resolves.toEqual({
        error: "unverified",
        unverifiedEmail: "Ada@x.co",
        email: "Ada@x.co",
    });
    expect(reportError).not.toHaveBeenCalled();
});

it("reports a database failure once, as the error Auth.js wrapped", async () => {
    const failure = new Error("db down");
    signIn.mockRejectedValue(authError("CallbackRouteError", failure));
    await expect(login()).resolves.toMatchObject({
        error: "Something went wrong",
    });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(expect.any(String), failure);
});

it("reports anything else once", async () => {
    signIn.mockRejectedValue(new Error("boom"));
    await expect(login()).resolves.toMatchObject({
        error: "An unexpected error occurred",
    });
    expect(reportError).toHaveBeenCalledTimes(1);
});
