/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { sendSetPasswordLinkAction } from "@/features/profile/actions/send-set-password-link";
import { updatePassword } from "@/features/profile/actions/update-password";
import { updateProfile } from "@/features/profile/actions/update-profile";
import {
    removeProfilePicture,
    uploadProfilePicture,
} from "@/features/profile/actions/upload-image";
import { PasswordForm } from "@/features/profile/components/password-form";
import { ProfileForm } from "@/features/profile/components/profile-form";
import { ProfilePicture } from "@/features/profile/components/profile-picture";

jest.mock("@/features/profile/actions/send-set-password-link", () => ({
    sendSetPasswordLinkAction: jest.fn(),
}));
jest.mock("@/features/profile/actions/update-password", () => ({
    updatePassword: jest.fn(),
}));
jest.mock("@/features/profile/actions/update-profile", () => ({
    updateProfile: jest.fn(),
}));
jest.mock("@/features/profile/actions/upload-image", () => ({
    removeProfilePicture: jest.fn(),
    uploadProfilePicture: jest.fn(),
}));

const lost = () => new TypeError("Failed to fetch");
// Waits: a button says it is busy for a moment after a failure shows.
const click = async (name: string) =>
    userEvent.click(await screen.findByRole("button", { name }));
const expectAlert = async (text: RegExp) =>
    expect(await screen.findByRole("alert")).toHaveTextContent(text);

beforeAll(() => {
    // jsdom has neither object URLs nor the modal methods of <dialog>.
    URL.createObjectURL = () => "blob:http://localhost/preview";
    URL.revokeObjectURL = () => {};
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

it("keeps a typed name", async () => {
    jest.mocked(updateProfile).mockRejectedValueOnce(lost());
    render(<ProfileForm initialName="Ada" />);
    await userEvent.type(screen.getByLabelText("Full Name"), " Byron");
    await click("Save name");

    await expectAlert(/safe to try again/);
    expect(screen.getByLabelText("Full Name")).toHaveValue("Ada Byron");
});

it("says the password may have changed", async () => {
    jest.mocked(updatePassword).mockRejectedValueOnce(lost());
    render(<PasswordForm />);
    for (const label of [
        /Current Password/,
        /^New Password/,
        /Confirm New Password/,
    ]) {
        await userEvent.type(screen.getByLabelText(label), "password123");
    }
    await click("Update Password");
    await expectAlert(/If your old password no longer works, use the new one/);
});

it("says to check for the link to set a password", async () => {
    jest.mocked(sendSetPasswordLinkAction).mockRejectedValueOnce(lost());
    render(<PasswordForm hasPassword={false} />);
    await click("Email me a link");
    await expectAlert(/Check your inbox/);
});

it("says uploading failed, and keeps the saved one", async () => {
    jest.mocked(uploadProfilePicture).mockRejectedValueOnce(lost());
    render(<ProfilePicture initials="AL" initialImageUrl="/api/a.png" />);
    await userEvent.upload(
        screen.getByLabelText("Choose an image"),
        new File(["x"], "me.png", { type: "image/png" }),
    );
    await click("Upload");

    await expectAlert(/safe to try again/);
    expect(
        screen.getByRole("img", { name: "Your profile picture" }),
    ).toBeInTheDocument();
});

it("keeps the dialog open when removing the picture fails", async () => {
    jest.mocked(removeProfilePicture).mockRejectedValueOnce(lost());
    render(<ProfilePicture initials="AL" initialImageUrl="/api/a.png" />);
    await click("Remove");
    await click("Remove picture");

    await expectAlert(/safe to try again/);
    expect(
        await screen.findByRole("button", { name: "Remove picture" }),
    ).toBeEnabled();
});
