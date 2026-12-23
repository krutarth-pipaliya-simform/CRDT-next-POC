/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { uploadDocumentImageAction } from "@/features/document/actions/upload-document-image";
import { ImageDialog } from "@/features/document/components/image-dialog";

jest.mock("@/features/document/actions/upload-document-image", () => ({
    uploadDocumentImageAction: jest.fn(),
}));

const upload = jest.mocked(uploadDocumentImageAction);

beforeAll(() => {
    // jsdom has no modal dialogs
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

function open() {
    const onInsert = jest.fn();
    const onClose = jest.fn();
    const { container } = render(
        <ImageDialog
            open
            onClose={onClose}
            onInsert={onInsert}
            workspaceId="w1"
            userId="u1"
        />,
    );
    return { onInsert, onClose, container };
}

const submit = () =>
    fireEvent.click(screen.getByRole("button", { name: "Insert image" }));

async function pickFile(container: HTMLElement) {
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("No file input");
    fireEvent.change(input, {
        target: {
            files: [new File(["fake"], "fake.png", { type: "image/png" })],
        },
    });
    await screen.findByAltText("Selected Preview");
}

it("shows the server's reason and inserts nothing when it refuses the file", async () => {
    upload.mockResolvedValue({ success: false, error: "Not really a PNG." });
    const { onInsert, onClose, container } = open();
    await pickFile(container);
    submit();
    expect(await screen.findByText("Not really a PNG.")).toBeInTheDocument();
    expect(onInsert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Insert image" })).toBeEnabled();
});

it("inserts nothing when the upload cannot reach the server", async () => {
    upload.mockRejectedValue(new TypeError("Failed to fetch"));
    const { onInsert, container } = open();
    await pickFile(container);
    submit();
    expect(await screen.findByText(/could not be uploaded/)).toBeVisible();
    expect(onInsert).not.toHaveBeenCalled();
});

it("inserts the stored file's address", async () => {
    upload.mockResolvedValue({
        success: true,
        data: { url: "/api/uploads/documents/a.png" },
    });
    const { onInsert, container } = open();
    await pickFile(container);
    submit();
    await waitFor(() =>
        expect(onInsert).toHaveBeenCalledWith({
            src: "/api/uploads/documents/a.png",
            alt: "fake.png",
        }),
    );
    expect(upload.mock.lastCall?.[0].get("userId")).toBe("u1");
});

it("refuses an image address that is not one", () => {
    const { onInsert } = open();
    fireEvent.click(screen.getByRole("tab", { name: "Image URL" }));
    const field = screen.getByRole("textbox", { name: "Image URL" });
    fireEvent.change(field, { target: { value: "not a url" } });
    submit();
    expect(onInsert).not.toHaveBeenCalled();
    expect(screen.getByText(/not an image address/)).toBeInTheDocument();

    fireEvent.change(field, { target: { value: "example.com/a.png" } });
    submit();
    expect(onInsert).toHaveBeenCalledWith({
        src: "https://example.com/a.png",
        alt: undefined,
    });
});
