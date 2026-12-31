/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { loginAction } from "@/features/auth/actions/login";
import { LoginForm } from "@/features/auth/components/login-form";

jest.mock("@/features/auth/actions/login", () => ({ loginAction: jest.fn() }));
jest.mock("@/features/auth/actions/resend-verification", () => ({
    resendVerificationAction: jest.fn(),
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("next/navigation", () => ({
    useSearchParams: () => mockParams,
}));
let mockParams = new URLSearchParams();

it("keeps the email after a failed sign-in", async () => {
    jest.mocked(loginAction).mockResolvedValue({
        error: "Invalid email or password",
        email: "ada@x.co",
    });
    render(<LoginForm />);

    await userEvent.type(screen.getByLabelText("Email"), "ada@x.co");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
        await screen.findByText("Invalid email or password"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("ada@x.co");
    expect(screen.getByLabelText("Password")).toHaveValue("");
});

it.each([
    ["unverified-provider-email", "has not verified your email address"],
    ["provider-email-unavailable", "could not get your email address"],
])("says why Google or GitHub was refused: %s", (error, message) => {
    mockParams = new URLSearchParams({ error });
    render(<LoginForm />);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
});
