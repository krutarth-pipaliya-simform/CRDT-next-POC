/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createDocumentAction } from "@/features/document/actions/create-document";
import { deleteDocumentAction } from "@/features/document/actions/delete-document";
import { DocumentList } from "@/features/document/components/document-list";
import { mockDialogElement } from "@/test/dialog-element";

const router = { push: jest.fn(), refresh: jest.fn() };
jest.mock("next/navigation", () => ({ useRouter: () => router }));
jest.mock("@/features/document/actions/create-document", () => ({
    createDocumentAction: jest.fn(),
}));
jest.mock("@/features/document/actions/delete-document", () => ({
    deleteDocumentAction: jest.fn(),
}));

const documents = ["Launch plan", "Race notes"].map((title, index) => ({
    id: `d${index + 1}`,
    title,
    workspaceId: "w1",
    createdAt: new Date(0),
    updatedAt: new Date(0),
}));

beforeAll(mockDialogElement);

function show(
    userRole: "ADMIN" | "MEMBER" | "GUEST" = "MEMBER",
    list: typeof documents = documents,
) {
    render(
        <DocumentList
            documents={list}
            workspaceId="w1"
            workspaceName="Pit wall"
            userRole={userRole}
        />,
    );
}
const titles = () => screen.getAllByRole("link").map((el) => el.textContent);

it("finds documents by title, whatever the letter case", async () => {
    show();
    const search = screen.getByRole("searchbox");
    await userEvent.type(search, " RACE ");
    expect(titles()).toEqual(["Race notes"]);
    expect(screen.getByText(/1 of 2 documents/)).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
        "href",
        "/w1/documents/d2",
    );

    await userEvent.type(search, "xyz");
    expect(screen.getByText(/No documents found/)).toBeInTheDocument();
    await userEvent.clear(search);
    expect(titles()).toHaveLength(2);
});

it("lets a guest read, but not create or delete", () => {
    show("GUEST");
    expect(screen.queryByRole("button", { name: "New document" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
});

it("does not ask a guest to start the first document", () => {
    show("GUEST", []);
    expect(screen.queryByRole("button", { name: /first document/ })).toBeNull();
});

describe("what the page says", () => {
    const canWrite = /type at the same time|Start one|Everyone can write/;

    it.each(["ADMIN", "MEMBER"] as const)("invites %s to write", (role) => {
        show(role, []);
        expect(
            screen.getByText(
                "Anyone here can open the same document and type at the same time. Edits save themselves.",
            ),
        ).toBeInTheDocument();
        expect(
            screen.getByText(
                "Start one and share it with Pit wall. Everyone can write in it at the same time.",
            ),
        ).toBeInTheDocument();
    });

    it("tells a guest they can read the documents", () => {
        show("GUEST");
        expect(screen.getByText(/^Open a document to read it/)).toBeVisible();
        expect(screen.queryByText(canWrite)).toBeNull();
    });

    it("tells a guest where the first document will appear", () => {
        show("GUEST", []);
        expect(
            screen.getByText("Documents that members start will show up here."),
        ).toBeVisible();
        expect(screen.queryByText(canWrite)).toBeNull();
    });
});

describe("creating", () => {
    const create = async (title: string) => {
        show("MEMBER", []);
        await userEvent.click(
            screen.getByRole("button", { name: "Create first document" }),
        );
        if (title) {
            await userEvent.type(screen.getByLabelText(/title/i), title);
        }
        await userEvent.click(
            screen.getByRole("button", { name: "Create document" }),
        );
    };

    it.each([
        ["Notes", "Notes"],
        ["", "Untitled Document"],
    ])("opens the new document (typed %j)", async (typed, title) => {
        jest.mocked(createDocumentAction).mockResolvedValue({
            success: true,
            data: { ...documents[0], id: "d9" },
        });
        await create(typed);
        expect(createDocumentAction).toHaveBeenCalledWith({
            workspaceId: "w1",
            title,
        });
        await waitFor(() =>
            expect(router.push).toHaveBeenCalledWith("/w1/documents/d9"),
        );
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("keeps the title when it fails", async () => {
        jest.mocked(createDocumentAction).mockResolvedValue({
            success: false,
            error: "Failed to create document",
        });
        await create("Notes");
        const field = screen.getByLabelText(/title/i);
        await waitFor(() =>
            expect(field).toHaveAccessibleDescription(/Failed to create/),
        );
        expect(field).toHaveValue("Notes");
        expect(router.push).not.toHaveBeenCalled();
    });
});

it("asks before deleting, and stays open when it fails", async () => {
    show();
    await userEvent.click(
        screen.getByRole("button", { name: "Delete Race notes" }),
    );
    expect(deleteDocumentAction).not.toHaveBeenCalled();

    const dialog = within(screen.getByRole("dialog"));
    const confirm = dialog.getByRole("button", { name: "Delete document" });
    jest.mocked(deleteDocumentAction).mockResolvedValue({
        success: false,
        error: "Failed to delete document",
    });
    await userEvent.click(confirm);
    expect(await dialog.findByRole("alert")).toHaveTextContent(
        "Failed to delete",
    );
    expect(router.refresh).not.toHaveBeenCalled();

    jest.mocked(deleteDocumentAction).mockResolvedValue({
        success: true,
        data: { id: "d2" },
    });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    expect(deleteDocumentAction).toHaveBeenLastCalledWith({
        id: "d2",
        workspaceId: "w1",
    });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
