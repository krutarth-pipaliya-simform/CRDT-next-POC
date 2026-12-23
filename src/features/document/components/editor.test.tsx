/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import * as Y from "yjs";

import { useDocumentCollab } from "../hooks/use-document-collab";
import { CollaborativeEditor } from "./editor";

jest.mock("../hooks/use-document-collab", () => ({
    useDocumentCollab: jest.fn(),
}));
jest.mock("../actions/upload-document-image", () => ({
    uploadDocumentImageAction: jest.fn(),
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
