/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import * as Y from "yjs";

import { discardDocumentImageAction } from "../actions/discard-document-image";
import { uploadDocumentImageAction } from "../actions/upload-document-image";
import { useDocumentCollab } from "../hooks/use-document-collab";
import { CollaborativeEditor } from "./editor";

jest.mock("../hooks/use-document-collab", () => ({
    useDocumentCollab: jest.fn(),
}));
jest.mock("../actions/upload-document-image", () => ({
    uploadDocumentImageAction: jest.fn(),
}));
jest.mock("../actions/discard-document-image", () => ({
    discardDocumentImageAction: jest.fn().mockResolvedValue({ success: true }),
}));

it("stays the opener's page when a refresh brings another user", () => {
    const ada = { id: "u1", name: "Ada" };
    jest.mocked(useDocumentCollab).mockReturnValue({
        ydoc: new Y.Doc(),
        provider: null,
        saveState: "saved",
        saveError: null,
        lastSavedAt: null,
        collaborators: [{ ...ada, color: "#000000" }],
        connectionStatus: "disconnected",
        title: "Plan",
        setTitle: jest.fn(),
        saveNow: jest.fn(),
        isReadOnly: false,
        readOnlyReason: null,
        isSignedOut: false,
        takeOverEditing: jest.fn(),
    });
    const editor = (currentUser: typeof ada) => (
        <CollaborativeEditor
            document={{
                id: "d1",
                title: "Plan",
                workspaceId: "w1",
                createdAt: new Date(0),
                updatedAt: new Date(0),
            }}
            workspaceId="w1"
            currentUser={currentUser}
            collabTicket={null}
            canEdit
        />
    );
    const { rerender } = render(editor(ada));
    rerender(editor({ id: "u2", name: "Ben" }));
    expect(jest.mocked(useDocumentCollab).mock.lastCall?.[0].currentUser).toBe(
        ada,
    );
    expect(screen.getByText("You")).toBeInTheDocument();
});

it("inserts no image when the page became read-only during its upload", async () => {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
    const ydoc = new Y.Doc();
    const collab = (isReadOnly: boolean) =>
        jest.mocked(useDocumentCollab).mockReturnValue({
            ydoc,
            provider: null,
            saveState: "saved",
            saveError: null,
            lastSavedAt: null,
            collaborators: [],
            connectionStatus: "disconnected",
            title: "Plan",
            setTitle: jest.fn(),
            saveNow: jest.fn(),
            isReadOnly,
            readOnlyReason: isReadOnly ? "taken_over" : null,
            isSignedOut: false,
            takeOverEditing: jest.fn(),
        });
    const page = () => (
        <CollaborativeEditor
            document={{
                id: "d1",
                title: "Plan",
                workspaceId: "w1",
                createdAt: new Date(0),
                updatedAt: new Date(0),
            }}
            workspaceId="w1"
            currentUser={{ id: "u1", name: "Ada" }}
            collabTicket={null}
            canEdit
        />
    );
    const insertImage = async (whileUploading: () => void) => {
        let finish = () => {};
        jest.mocked(uploadDocumentImageAction).mockReturnValue(
            new Promise((resolve) => {
                finish = () =>
                    resolve({
                        success: true,
                        data: { url: "/a.png", receipt: "r" },
                    });
            }),
        );
        fireEvent.click(screen.getByRole("button", { name: "Insert image" }));
        const input = document.querySelector('input[type="file"]');
        if (!input) throw new Error("No file input");
        fireEvent.change(input, {
            target: {
                files: [new File(["x"], "a.png", { type: "image/png" })],
            },
        });
        await screen.findByAltText("Selected Preview");
        const dialog = within(screen.getByRole("dialog"));
        fireEvent.click(dialog.getByRole("button", { name: "Insert image" }));
        whileUploading();
        await act(async () => finish());
    };
    const images = () =>
        ydoc.getXmlFragment("default").toString().split("<image").length - 1;

    collab(false);
    const { rerender } = render(page());
    await screen.findByRole("button", { name: "Insert image" });
    await insertImage(() => {});
    expect(images()).toBe(1);
    expect(discardDocumentImageAction).not.toHaveBeenCalled();

    await insertImage(() => {
        collab(true);
        rerender(page());
    });
    expect(images()).toBe(1);
    // Nothing shows it, so it is not kept.
    expect(discardDocumentImageAction).toHaveBeenCalledTimes(1);
});
