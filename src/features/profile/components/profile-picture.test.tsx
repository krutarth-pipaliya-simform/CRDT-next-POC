/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
    removeProfilePicture,
    uploadProfilePicture,
} from "@/features/profile/actions/upload-image";
import { ProfilePicture } from "@/features/profile/components/profile-picture";

jest.mock("@/features/profile/actions/upload-image", () => ({
    removeProfilePicture: jest.fn(),
    uploadProfilePicture: jest.fn(),
}));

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

const picture = () =>
    screen.queryByRole("img", { name: "Your profile picture" });

async function upload() {
    await userEvent.upload(
        screen.getByLabelText("Choose an image"),
        new File(["x"], "me.png", { type: "image/png" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));
}

describe("ProfilePicture", () => {
    it("shows a picture uploaded after removing one, without a reload", async () => {
        jest.mocked(removeProfilePicture).mockResolvedValue({
            success: true,
            data: { message: "Removed" },
        });
        jest.mocked(uploadProfilePicture).mockResolvedValue({
            success: true,
            data: {
                message: "Updated",
                imageUrl: "/api/uploads/profiles/b.png",
            },
        });
        render(
            <ProfilePicture
                initials="AL"
                initialImageUrl="/api/uploads/profiles/a.png"
            />,
        );

        await userEvent.click(screen.getByRole("button", { name: "Remove" }));
        await userEvent.click(
            screen.getByRole("button", { name: "Remove picture" }),
        );
        expect(await screen.findByText("Removed")).toBeInTheDocument();
        expect(picture()).not.toBeInTheDocument();

        await upload();
        expect(await screen.findByText("Updated")).toBeInTheDocument();
        expect(screen.queryByText("Removed")).not.toBeInTheDocument();
        expect(picture()?.querySelector("img")?.getAttribute("src")).toContain(
            "b.png",
        );
        expect(
            screen.getByRole("button", { name: "Remove" }),
        ).toBeInTheDocument();
    });

    it.each([
        [
            "a PDF",
            new File(["x"], "a.pdf", { type: "application/pdf" }),
            /Only JPEG/,
        ],
        [
            "an image over 5 MB",
            new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.png", {
                type: "image/png",
            }),
            /too large/,
        ],
    ])(
        "refuses %s when it is chosen, without a preview",
        async (_, file, message) => {
            render(<ProfilePicture initials="AL" />);
            const input =
                screen.getByLabelText<HTMLInputElement>("Choose an image");
            await userEvent.setup({ applyAccept: false }).upload(input, file);

            expect(await screen.findByText(message)).toBeInTheDocument();
            expect(picture()).not.toBeInTheDocument();
            expect(input.value).toBe("");
        },
    );

    it("drops the preview of a file the browser cannot open", async () => {
        render(<ProfilePicture initials="AL" />);
        await userEvent.upload(
            screen.getByLabelText("Choose an image"),
            new File(["x"], "fake.png", { type: "image/png" }),
        );
        const preview = picture()?.querySelector("img");
        if (!preview) throw new Error("no preview");
        fireEvent.error(preview);

        expect(
            await screen.findByText(/not a valid JPEG, PNG or WebP image/),
        ).toBeInTheDocument();
        expect(picture()).not.toBeInTheDocument();
    });

    it("goes back to the initials when the upload is refused", async () => {
        jest.mocked(uploadProfilePicture).mockResolvedValue({
            success: false,
            error: "Not an image",
            code: "INVALID_CONTENT",
        });
        render(<ProfilePicture initials="AL" />);

        await upload();
        expect(await screen.findByText("Not an image")).toBeInTheDocument();
        expect(picture()).not.toBeInTheDocument();
    });
});
