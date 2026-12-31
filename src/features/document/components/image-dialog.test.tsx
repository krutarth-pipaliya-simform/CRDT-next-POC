/**
 * @jest-environment jsdom
 */
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react";

import { discardDocumentImageAction } from "@/features/document/actions/discard-document-image";
import { uploadDocumentImageAction } from "@/features/document/actions/upload-document-image";
import { ImageDialog } from "@/features/document/components/image-dialog";

jest.mock("@/features/document/actions/upload-document-image", () => ({
    uploadDocumentImageAction: jest.fn(),
}));
jest.mock("@/features/document/actions/discard-document-image", () => ({
    discardDocumentImageAction: jest.fn(),
}));

const upload = jest.mocked(uploadDocumentImageAction);
const discard = jest.mocked(discardDocumentImageAction);

beforeEach(() => {
    discard.mockResolvedValue({ success: true });
});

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
    const onInsert = jest.fn(() => true);
    const onClose = jest.fn();
    const { container, unmount } = render(
        <ImageDialog
            open
            onClose={onClose}
            onInsert={onInsert}
            workspaceId="w1"
            userId="u1"
        />,
    );
    return { onInsert, onClose, container, unmount };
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
        data: { url: "/api/uploads/documents/a.png", receipt: "r" },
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
    expect(discard).not.toHaveBeenCalled();
});

it("takes the file back when the page is left during its upload", async () => {
    let finish = () => {};
    upload.mockReturnValue(
        new Promise((resolve) => {
            finish = () =>
                resolve({
                    success: true,
                    data: { url: "/a.png", receipt: "r" },
                });
        }),
    );
    const { container, onInsert, unmount } = open();
    await pickFile(container);
    submit();
    unmount();
    await act(async () => finish());
    expect(onInsert).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledWith({ url: "/a.png", receipt: "r" });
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

describe("closing the dialog during an upload", () => {
    type UploadResult = Awaited<ReturnType<typeof uploadDocumentImageAction>>;

    async function closeWhileUploading() {
        let finish: (result: UploadResult) => void = () => {};
        let fail: (reason: Error) => void = () => {};
        upload.mockReturnValue(
            new Promise((resolve, reject) => {
                finish = resolve;
                fail = reject;
            }),
        );
        const onInsert = jest.fn(() => true);
        const onClose = jest.fn();
        const dialog = (isOpen: boolean) => (
            <ImageDialog
                open={isOpen}
                onClose={onClose}
                onInsert={onInsert}
                workspaceId="w1"
                userId="u1"
            />
        );
        const { container, rerender } = render(dialog(true));
        await pickFile(container);
        submit();
        // Escape
        fireEvent(
            screen.getByRole("dialog"),
            new Event("cancel", { cancelable: true }),
        );
        expect(onClose).toHaveBeenCalledTimes(1);
        rerender(dialog(false));
        onClose.mockClear();
        return {
            container,
            onInsert,
            onClose,
            reopen: () => rerender(dialog(true)),
            finish: (result: UploadResult) => act(async () => finish(result)),
            fail: () => act(async () => fail(new TypeError("Failed to fetch"))),
        };
    }

    const stored: UploadResult = {
        success: true,
        data: { url: "/api/uploads/documents/a.png", receipt: "r" },
    };

    it("inserts nothing and takes the stored file back", async () => {
        const { finish, onInsert, onClose } = await closeWhileUploading();
        await finish(stored);
        expect(onInsert).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(discard.mock.calls).toEqual([
            [{ url: "/api/uploads/documents/a.png", receipt: "r" }],
        ]);
    });

    it("has nothing to take back when the server refused the file", async () => {
        const { finish } = await closeWhileUploading();
        await finish({ success: false, error: "Not really a PNG." });
        expect(discard).not.toHaveBeenCalled();
    });

    it("stays quiet when taking the file back fails", async () => {
        discard.mockRejectedValue(new TypeError("Failed to fetch"));
        const { finish, reopen } = await closeWhileUploading();
        reopen();
        await finish(stored);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("leaves a reopened dialog alone when the upload succeeds", async () => {
        const { container, reopen, finish, onInsert, onClose } =
            await closeWhileUploading();
        reopen();
        await pickFile(container);
        await finish(stored);
        expect(onInsert).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByAltText("Selected Preview")).toBeInTheDocument();
    });

    it("leaves a second upload running when the first one fails", async () => {
        const { container, reopen, fail } = await closeWhileUploading();
        reopen();
        await pickFile(container);
        upload.mockReturnValue(new Promise(() => {}));
        submit();
        await fail();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Uploading…" }),
        ).toBeDisabled();
    });
});

it("offers Cancel while an upload runs", async () => {
    upload.mockReturnValue(new Promise(() => {}));
    const { container, onClose } = open();
    await pickFile(container);
    submit();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
});

it("does not show a file that was still being read when the dialog closed", async () => {
    const read = jest
        .spyOn(FileReader.prototype, "readAsDataURL")
        .mockImplementation(() => {});
    const { container } = open();
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("No file input");
    fireEvent.change(input, {
        target: { files: [new File(["x"], "x.png", { type: "image/png" })] },
    });
    const reader = read.mock.contexts[0];
    if (!(reader instanceof FileReader)) throw new Error("No reader");
    read.mockRestore();
    fireEvent(
        screen.getByRole("dialog"),
        new Event("cancel", { cancelable: true }),
    );
    // Its `result` is set by a real read, after the dialog closed.
    await act(async () => {
        const done = new Promise((resolve) =>
            reader.addEventListener("loadend", resolve),
        );
        reader.readAsDataURL(new Blob(["x"], { type: "image/png" }));
        await done;
    });
    expect(screen.queryByAltText("Selected Preview")).not.toBeInTheDocument();
});

it("inserts nothing when the image is removed during its upload", async () => {
    let finish = () => {};
    upload.mockReturnValue(
        new Promise((resolve) => {
            finish = () =>
                resolve({
                    success: true,
                    data: { url: "/a.png", receipt: "r" },
                });
        }),
    );
    const { container, onInsert, onClose } = open();
    await pickFile(container);
    submit();
    fireEvent.click(
        screen.getByRole("button", { name: "Remove selected image" }),
    );
    await act(async () => finish());
    expect(onInsert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Another image can be chosen at once.
    await pickFile(container);
    expect(screen.getByRole("button", { name: "Insert image" })).toBeEnabled();
});
