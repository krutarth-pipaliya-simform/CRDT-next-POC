import { revalidatePath } from "next/cache";

import {
    forgetActivity,
    recordActivity,
} from "@/features/activity/lib/record-activity";
import { createDocumentAction } from "@/features/document/actions/create-document";
import { deleteDocumentAction } from "@/features/document/actions/delete-document";
import { updateDocumentAction } from "@/features/document/actions/update-document";
import {
    forgetNotifications,
    notify,
} from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/activity/lib/record-activity", () => ({
    recordActivity: jest.fn(),
    forgetActivity: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({
    notify: jest.fn(),
    forgetNotifications: jest.fn(),
}));

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    db.document.findFirst.mockResolvedValue({ content: null });
    db.document.create.mockImplementation(async ({ data }) => ({
        id: "d1",
        ...data,
    }));
    db.document.update.mockImplementation(async ({ data }) => ({
        id: "d1",
        ...data,
    }));
});

function expectNothingWritten() {
    for (const write of [
        db.document.create,
        db.document.update,
        db.document.delete,
        notify,
        recordActivity,
        forgetActivity,
        forgetNotifications,
        revalidatePath,
    ]) {
        expect(write).not.toHaveBeenCalled();
    }
}

type Action = (input: unknown) => Promise<{ success: boolean }>;
describe.each<[string, Action, object, string]>([
    [
        "create",
        createDocumentAction,
        { workspaceId: "w1", title: "Notes" },
        "Failed to create document",
    ],
    [
        "rename",
        updateDocumentAction,
        { id: "d1", workspaceId: "w1", title: "Notes" },
        "Failed to update document",
    ],
    [
        "delete",
        deleteDocumentAction,
        { id: "d1", workspaceId: "w1" },
        "Failed to delete document",
    ],
])("%s", (_name, action, input, failure) => {
    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect(await action(input)).toEqual({
            success: false,
            error: "Unauthorized",
        });
        expectNothingWritten();
    });

    it.each(["GUEST" as const, null])("refuses the role %s", async (role) => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(role);
        expect(await action(input)).toMatchObject({
            error: expect.stringContaining("do not have permission"),
        });
        expect(getWorkspaceRole).toHaveBeenCalledWith("w1");
        expectNothingWritten();
    });

    it("refuses input without a workspace", async () => {
        expect(await action({ ...input, workspaceId: "" })).toMatchObject({
            error: "Workspace ID is required",
        });
        expectNothingWritten();
    });

    it("refreshes the list", async () => {
        expect((await action(input)).success).toBe(true);
        expect(revalidatePath).toHaveBeenCalledWith("/w1/documents");
    });

    it("reports a database failure and refreshes nothing", async () => {
        const down = () => Promise.reject(new Error("down"));
        db.document.create.mockImplementation(down);
        db.$transaction.mockImplementation(down);
        db.document.delete.mockImplementation(async () => {});
        expect(await action(input)).toEqual({ success: false, error: failure });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

it.each([
    [" Notes ", "Notes"],
    ["   ", "Untitled Document"],
    [undefined, "Untitled Document"],
])("names a new document %j as %j", async (title, stored) => {
    await createDocumentAction({ workspaceId: "w1", title });
    expect(db.document.create.mock.calls[0][0].data).toEqual({
        workspaceId: "w1",
        title: stored,
    });
});

it("tells the others about a new document, not its author", async () => {
    await createDocumentAction({ workspaceId: "w1", title: "Notes" });
    expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
            type: "DOCUMENT_CREATED",
            href: "/w1/documents/d1",
            excludeUserIds: ["u1"],
        }),
    );
    expect(recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ subject: "Notes", targetId: "d1" }),
    );
});

it("only touches a document of the workspace the role was checked in", async () => {
    await updateDocumentAction({ id: "d1", workspaceId: "w1", title: "New" });
    await deleteDocumentAction({ id: "d1", workspaceId: "w1" });
    const where = { id: "d1", workspaceId: "w1" };
    expect(db.document.update.mock.calls[0][0]).toMatchObject({
        where,
        data: { title: "New" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/w1/documents/d1");
    expect(db.document.delete).toHaveBeenCalledWith({ where });
    for (const forget of [forgetActivity, forgetNotifications]) {
        expect(forget).toHaveBeenCalledWith("w1", "d1");
        // In this order, or a row being written right now would stay.
        expect(db.document.delete.mock.invocationCallOrder[0]).toBeLessThan(
            jest.mocked(forget).mock.invocationCallOrder[0],
        );
    }
});

it("does not rename a document that is gone", async () => {
    db.document.findFirst.mockResolvedValue(null);
    expect(
        await updateDocumentAction({ id: "d1", workspaceId: "w1", title: "X" }),
    ).toEqual({ success: false, error: "Document not found" });
    expectNothingWritten();
});

it("refuses an empty new name", async () => {
    expect(
        await updateDocumentAction({ id: "d1", workspaceId: "w1", title: " " }),
    ).toEqual({ success: false, error: "Title cannot be empty" });
    expectNothingWritten();
});
