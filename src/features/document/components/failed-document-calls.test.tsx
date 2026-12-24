/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createDocumentAction } from "@/features/document/actions/create-document";
import { deleteDocumentAction } from "@/features/document/actions/delete-document";
import { CreateDocumentDialog } from "@/features/document/components/create-document-dialog";
import { DocumentCard } from "@/features/document/components/document-card";

const mockRouter = { push: jest.fn(), refresh: jest.fn() };
jest.mock("next/navigation", () => ({
    ...jest.requireActual("next/navigation"),
    useRouter: () => mockRouter,
}));
jest.mock("@/features/document/actions/create-document", () => ({
    createDocumentAction: jest.fn(),
}));
jest.mock("@/features/document/actions/delete-document", () => ({
    deleteDocumentAction: jest.fn(),
}));

const document = {
    id: "d1",
    title: "Race notes",
    updatedAt: new Date(),
} as Parameters<typeof DocumentCard>[0]["document"];

// Waits: a button says it is busy for a moment after a failure shows.
const click = async (name: string) =>
    userEvent.click(await screen.findByRole("button", { name }));

beforeAll(() => {
    // jsdom does not implement the modal methods of <dialog>.
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

it("keeps the dialog and title when creating fails, then creates", async () => {
    const onClose = jest.fn();
    jest.mocked(createDocumentAction)
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({
            success: true,
            data: { id: "d2" },
        } as Awaited<ReturnType<typeof createDocumentAction>>);
    render(<CreateDocumentDialog workspaceId="w1" open onClose={onClose} />);

    const title = screen.getByLabelText("Document title");
    await userEvent.type(title, "Lap plan");
    await click("Create document");
    expect(
        await screen.findByText(/look for it before trying again/),
    ).toBeInTheDocument();
    expect(title).toHaveValue("Lap plan");
    expect(onClose).not.toHaveBeenCalled();

    await click("Create document");
    await waitFor(() =>
        expect(mockRouter.push).toHaveBeenCalledWith("/w1/documents/d2"),
    );
});

it("keeps the delete dialog open when the call fails, then deletes", async () => {
    jest.mocked(deleteDocumentAction)
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({ success: true } as Awaited<
            ReturnType<typeof deleteDocumentAction>
        >);
    render(<DocumentCard document={document} workspaceId="w1" canManage />);

    await click("Delete Race notes");
    await click("Delete document");
    expect(await screen.findByRole("alert")).toHaveTextContent(
        /whether it is still there/,
    );
    expect(mockRouter.refresh).not.toHaveBeenCalled();

    await click("Delete document");
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalled());
});
