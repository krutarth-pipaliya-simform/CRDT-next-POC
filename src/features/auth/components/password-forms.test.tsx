/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { signIn } from "next-auth/react";

import { requestPasswordResetAction } from "@/features/auth/actions/request-password-reset";
import { resetPasswordAction } from "@/features/auth/actions/reset-password";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";
import { SocialAuthButtons } from "@/features/auth/components/social-auth-buttons";
import { sendSetPasswordLinkAction } from "@/features/profile/actions/send-set-password-link";
import { updatePassword } from "@/features/profile/actions/update-password";
import { updateProfile } from "@/features/profile/actions/update-profile";
import { PasswordForm } from "@/features/profile/components/password-form";
import { ProfileForm } from "@/features/profile/components/profile-form";

jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("@/features/auth/actions/request-password-reset", () => ({
    requestPasswordResetAction: jest.fn(),
}));
jest.mock("@/features/auth/actions/reset-password", () => ({
    resetPasswordAction: jest.fn(),
}));
jest.mock("@/features/profile/actions/send-set-password-link", () => ({
    sendSetPasswordLinkAction: jest.fn(),
}));
jest.mock("@/features/profile/actions/update-password", () => ({
    updatePassword: jest.fn(),
}));
jest.mock("@/features/profile/actions/update-profile", () => ({
    updateProfile: jest.fn(),
}));

const press = (name: string) =>
    userEvent.click(screen.getByRole("button", { name }));

/** What the form sent in its last submit. */
const sent = (action: (state: unknown, form: FormData) => unknown) =>
    Object.fromEntries(jest.mocked(action).mock.lastCall?.[1].entries() ?? []);

describe("ForgotPasswordForm", () => {
    const send = async () => {
        render(<ForgotPasswordForm />);
        await userEvent.type(screen.getByLabelText(/Email/), "ada@x.co");
        await press("Send reset link");
    };

    it("replaces the form with the answer", async () => {
        jest.mocked(requestPasswordResetAction).mockResolvedValue({
            success: true,
            message: "If an account exists, a link is on its way.",
        });
        await send();
        expect(await screen.findByText(/is on its way/)).toBeInTheDocument();
        expect(sent(requestPasswordResetAction)).toEqual({ email: "ada@x.co" });
        expect(screen.queryByLabelText(/Email/)).toBeNull();
        // Only a development build hands out the link itself.
        expect(screen.queryByText("Reset password now")).toBeNull();
    });

    it("keeps the form when it is refused", async () => {
        jest.mocked(requestPasswordResetAction).mockResolvedValue({
            success: false,
            error: "Invalid email address",
        });
        await send();
        expect(
            await screen.findByText("Invalid email address"),
        ).toBeInTheDocument();
        expect(screen.getByLabelText(/Email/)).toBeInTheDocument();
    });
});

describe("ResetPasswordForm", () => {
    it("offers a new link instead of the form when the link is spent", () => {
        render(<ResetPasswordForm token="" linkError="This link expired." />);
        expect(screen.getByText("This link expired.")).toBeVisible();
        expect(
            screen.getByRole("link", { name: "Request a new link" }),
        ).toHaveAttribute("href", "/forgot-password");
        expect(screen.queryByLabelText(/^New password/)).toBeNull();
    });

    const send = async () => {
        render(<ResetPasswordForm token="tok" />);
        await userEvent.type(
            screen.getByLabelText(/^New password/),
            "password1",
        );
        await userEvent.type(
            screen.getByLabelText(/^Confirm new password/),
            "password2",
        );
        await press("Set new password");
    };

    it("sends the link's token, and leads to the login page", async () => {
        jest.mocked(resetPasswordAction).mockResolvedValue({
            success: true,
            message: "Your password has been changed.",
        });
        await send();
        expect(
            await screen.findByRole("link", { name: "Log in" }),
        ).toBeVisible();
        expect(sent(resetPasswordAction)).toEqual({
            token: "tok",
            password: "password1",
            confirmPassword: "password2",
        });
        expect(screen.queryByLabelText(/^New password/)).toBeNull();
    });

    it("says what is wrong and offers a new link", async () => {
        jest.mocked(resetPasswordAction).mockResolvedValue({
            success: false,
            error: "Passwords do not match",
        });
        await send();
        expect(
            await screen.findByText("Passwords do not match"),
        ).toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: "Request a new link" }),
        ).toHaveAttribute("href", "/forgot-password");
    });
});

it.each([
    ["Google", "google"],
    ["GitHub", "github"],
])("signs in with %s, but never on to another site", async (name, id) => {
    const { rerender } = render(
        <SocialAuthButtons callbackUrl="/invite/abc" />,
    );
    await press(name);
    expect(signIn).toHaveBeenLastCalledWith(id, { redirectTo: "/invite/abc" });

    rerender(<SocialAuthButtons callbackUrl="//evil.example" />);
    await press(name);
    expect(signIn).toHaveBeenLastCalledWith(id, { redirectTo: "/dashboard" });
});

describe("PasswordForm", () => {
    const fill = async () => {
        render(<PasswordForm />);
        for (const label of [
            /^Current Password/,
            /^New Password/,
            /^Confirm New Password/,
        ]) {
            await userEvent.type(screen.getByLabelText(label), "password1");
        }
        await press("Update Password");
    };

    it("changes the password and clears the fields", async () => {
        jest.mocked(updatePassword).mockResolvedValue({
            success: true,
            data: { message: "Password updated successfully" },
        });
        await fill();
        expect(
            await screen.findByText("Password updated successfully"),
        ).toBeInTheDocument();
        expect(sent(updatePassword)).toEqual({
            currentPassword: "password1",
            newPassword: "password1",
            confirmPassword: "password1",
        });
        await waitFor(() =>
            expect(screen.getByLabelText(/^Current Password/)).toHaveValue(""),
        );
    });

    it("says why it was not changed", async () => {
        jest.mocked(updatePassword).mockResolvedValue({
            success: false,
            error: "Incorrect current password",
            code: "INVALID_PASSWORD",
        });
        await fill();
        expect(
            await screen.findByText("Incorrect current password"),
        ).toBeInTheDocument();
    });

    it("offers an account without a password a link instead", async () => {
        jest.mocked(sendSetPasswordLinkAction).mockResolvedValue({
            success: true,
            message: "A link is on its way to ada@x.co.",
        });
        render(
            <PasswordForm
                hasPassword={false}
                providers={["Google", "GitHub"]}
            />,
        );
        expect(
            screen.getByText(/You sign in with Google or GitHub/),
        ).toBeInTheDocument();
        expect(screen.queryByLabelText(/Password/)).toBeNull();
        await press("Email me a link");
        expect(
            await screen.findByText("A link is on its way to ada@x.co."),
        ).toBeInTheDocument();
    });

    it("says when that link could not be sent", async () => {
        jest.mocked(sendSetPasswordLinkAction).mockResolvedValue({
            success: false,
            error: "Could not send the link.",
        });
        render(<PasswordForm hasPassword={false} />);
        await press("Email me a link");
        expect(
            await screen.findByText("Could not send the link."),
        ).toBeInTheDocument();
    });
});

describe("ProfileForm", () => {
    const rename = async (name: string) => {
        render(<ProfileForm initialName="Ada" />);
        const field = screen.getByLabelText("Full Name");
        await userEvent.clear(field);
        await userEvent.type(field, name);
        await press("Save name");
    };

    it("keeps a refused name in the field", async () => {
        jest.mocked(updateProfile).mockResolvedValue({
            success: false,
            error: "Name must be at least 2 characters",
            code: "VALIDATION_ERROR",
            name: "B",
        });
        await rename("B");
        expect(await screen.findByText(/at least 2/)).toBeInTheDocument();
        expect(screen.getByLabelText("Full Name")).toHaveValue("B");
    });

    it("confirms a saved name", async () => {
        jest.mocked(updateProfile).mockResolvedValue({
            success: true,
            data: { message: "Name updated successfully" },
        });
        await rename("Bo");
        expect(
            await screen.findByText("Name updated successfully"),
        ).toBeInTheDocument();
        expect(sent(updateProfile)).toEqual({ name: "Bo" });
    });
});
