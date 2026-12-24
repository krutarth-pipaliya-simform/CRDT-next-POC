import { AuthError } from "next-auth";

import { loginAction } from "@/features/auth/actions/login";
import { reportError } from "@/lib/report-error";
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

function login() {
    const data = new FormData();
    data.set("email", "ada@x.co");
    data.set("password", "password123");
    return loginAction(null, data);
}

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
    await expect(login()).resolves.toMatchObject({
        error: "Invalid email or password",
    });
    expect(reportError).not.toHaveBeenCalled();
});

it("does not report an unverified email", async () => {
    signIn.mockRejectedValue(
        authError("CallbackRouteError", new Error("email_not_verified")),
    );
    await expect(login()).resolves.toMatchObject({ error: "unverified" });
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
    await expect(login()).resolves.toHaveProperty("error");
    expect(reportError).toHaveBeenCalledTimes(1);
});
