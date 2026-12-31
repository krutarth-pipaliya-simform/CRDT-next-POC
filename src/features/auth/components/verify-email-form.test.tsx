/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { verifyEmailAction } from "@/features/auth/actions/verify-email";
import { VerifyEmailForm } from "@/features/auth/components/verify-email-form";

jest.mock("@/features/auth/actions/verify-email", () => ({
    verifyEmailAction: jest.fn(),
}));

async function send() {
    render(
        <VerifyEmailForm
            token="tok"
            email="a@b.co"
            loginHref="/login?callbackUrl=%2Fa"
        />,
    );
    await userEvent.type(screen.getByLabelText(/Password/), "password-1");
    await userEvent.click(screen.getByRole("button", { name: "Verify email" }));
}

it("sends the link's token with the password, then leads to the login", async () => {
    jest.mocked(verifyEmailAction).mockResolvedValue({ success: true });
    await send();
    expect(
        await screen.findByRole("link", { name: "Proceed to log in" }),
    ).toHaveAttribute("href", "/login?callbackUrl=%2Fa");
    // Read out, and where the keyboard goes on from.
    expect(screen.getByRole("status")).toHaveFocus();
    const form = jest.mocked(verifyEmailAction).mock.lastCall?.[1];
    expect(Object.fromEntries(form?.entries() ?? [])).toEqual({
        token: "tok",
        password: "password-1",
    });
    expect(screen.queryByLabelText(/Password/)).toBeNull();
});

it("keeps the form when the password is wrong, and offers a new one", async () => {
    jest.mocked(verifyEmailAction).mockResolvedValue({
        success: false,
        error: "That is not the password of this account.",
        field: "password",
    });
    await send();
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "That is not the password of this account.",
    );
    expect(screen.getByLabelText(/Password/)).toHaveAttribute(
        "aria-invalid",
        "true",
    );
    expect(screen.getByText(/signed up as a@b.co/)).toBeInTheDocument();
    expect(
        screen.getByRole("link", { name: "Choose a new password" }),
    ).toHaveAttribute("href", "/forgot-password");
});

it("shows any other problem apart from the password", async () => {
    jest.mocked(verifyEmailAction).mockResolvedValue({
        success: false,
        error: "This verification link has expired.",
    });
    await send();
    expect(await screen.findByRole("alert")).toHaveTextContent("has expired");
    expect(screen.getByLabelText(/Password/)).not.toHaveAttribute(
        "aria-invalid",
        "true",
    );
});
