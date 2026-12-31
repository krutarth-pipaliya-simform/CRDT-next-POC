/**
 * @jest-environment jsdom
 */
import { Component, type ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
    loginAction,
    type LoginActionResult,
} from "@/features/auth/actions/login";
import { registerAction } from "@/features/auth/actions/register";
import { requestPasswordResetAction } from "@/features/auth/actions/request-password-reset";
import { resendVerificationAction } from "@/features/auth/actions/resend-verification";
import { resetPasswordAction } from "@/features/auth/actions/reset-password";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { LoginForm } from "@/features/auth/components/login-form";
import { RegisterForm } from "@/features/auth/components/register-form";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

jest.mock("@/features/auth/actions/login", () => ({ loginAction: jest.fn() }));
jest.mock("@/features/auth/actions/register", () => ({
    registerAction: jest.fn(),
}));
jest.mock("@/features/auth/actions/request-password-reset", () => ({
    requestPasswordResetAction: jest.fn(),
}));
jest.mock("@/features/auth/actions/resend-verification", () => ({
    resendVerificationAction: jest.fn(),
}));
jest.mock("@/features/auth/actions/reset-password", () => ({
    resetPasswordAction: jest.fn(),
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("next/navigation", () => ({
    ...jest.requireActual("next/navigation"),
    useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => jest.clearAllMocks());

const lost = () => new TypeError("Failed to fetch");
const type = (label: string, text: string) =>
    userEvent.type(screen.getByLabelText(label), text);
// Waits: a button says it is busy for a moment after a failure shows.
const click = async (name: string) =>
    userEvent.click(await screen.findByRole("button", { name }));

it("signing in without an answer keeps the email", async () => {
    jest.mocked(loginAction).mockRejectedValueOnce(lost());
    render(<LoginForm />);
    await type("Email", "ada@x.co");
    await type("Password", "password123");
    await click("Sign in");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /safe to try again/,
    );
    expect(screen.getByLabelText("Email")).toHaveValue("ada@x.co");
});

it("resending the verification email without an answer says to check", async () => {
    jest.mocked(loginAction).mockResolvedValueOnce({
        error: "unverified",
        unverifiedEmail: "ada@x.co",
        email: "ada@x.co",
    });
    jest.mocked(resendVerificationAction).mockRejectedValueOnce(lost());
    render(<LoginForm />);
    await type("Email", "ada@x.co");
    await type("Password", "password123");
    await click("Sign in");
    await userEvent.click(
        await screen.findByRole("button", {
            name: "Resend verification email",
        }),
    );

    expect(await screen.findByText(/Check your inbox/)).toBeInTheDocument();
});

it("registering without an answer keeps the name and email", async () => {
    jest.mocked(registerAction).mockRejectedValueOnce(lost());
    render(<RegisterForm />);
    await type("Name", "Ada");
    await type("Email", "ada@x.co");
    await type("Password", "password123");
    await click("Create account");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /Try logging in before you register again/,
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Ada");
    expect(screen.getByLabelText("Email")).toHaveValue("ada@x.co");
});

it("asking for a reset link without an answer keeps the email", async () => {
    jest.mocked(requestPasswordResetAction).mockRejectedValueOnce(lost());
    render(<ForgotPasswordForm />);
    await type("Email", "ada@x.co");
    await click("Send reset link");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /Check your inbox/,
    );
    expect(screen.getByLabelText("Email")).toHaveValue("ada@x.co");
});

it("setting a new password without an answer says to try it", async () => {
    jest.mocked(resetPasswordAction).mockRejectedValueOnce(lost());
    render(<ResetPasswordForm token="t" />);
    await type("New password", "password123");
    await type("Confirm new password", "password123");
    await click("Set new password");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /Try logging in with the new password/,
    );
});

it("leaves the redirect after signing in to Next.js", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
        digest: "NEXT_REDIRECT;push;/dashboard;303;",
    });
    class Boundary extends Component<
        { children: ReactNode },
        { error: unknown }
    > {
        state = { error: null };
        static getDerivedStateFromError(error: unknown) {
            return { error };
        }
        render() {
            return this.state.error === redirect
                ? "redirected"
                : this.props.children;
        }
    }
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.mocked(loginAction).mockRejectedValueOnce(redirect);
    render(
        <Boundary>
            <LoginForm />
        </Boundary>,
    );
    await type("Email", "ada@x.co");
    await type("Password", "password123");
    await click("Sign in");

    expect(await screen.findByText("redirected")).toBeInTheDocument();
    log.mockRestore();
});

it("announces the same failure again, and keeps the focus on the button", async () => {
    let answer: (result: LoginActionResult) => void = () => {};
    jest.mocked(loginAction).mockImplementation(
        () =>
            new Promise((resolve) => {
                answer = resolve;
            }),
    );
    const refuse = () =>
        act(async () => answer({ error: "Wrong password", email: "ada@x.co" }));
    render(<LoginForm />);
    const submit = async () => {
        await userEvent.clear(screen.getByLabelText("Password"));
        await type("Password", "password123");
        await click("Sign in");
    };
    await type("Email", "ada@x.co");
    await submit();
    expect(screen.getByRole("button", { name: "Signing in…" })).toHaveFocus();
    // A second press while it runs does not send a second request.
    await click("Signing in…");
    expect(loginAction).toHaveBeenCalledTimes(1);
    await refuse();
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Wrong password",
    );
    expect(
        await screen.findByRole("button", { name: "Sign in" }),
    ).toHaveFocus();

    await submit();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await refuse();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
});
