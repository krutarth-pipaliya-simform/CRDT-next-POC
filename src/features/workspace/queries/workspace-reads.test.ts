import {
    getActivityEvents,
    getActivityEventsForUser,
} from "@/features/activity/queries/get-activity-events";
import { getChatReadReceipts } from "@/features/chat/queries/get-chat-read-receipts";
import { getWorkspaceMessages } from "@/features/chat/queries/get-workspace-messages";
import { getDocument } from "@/features/document/queries/get-document";
import { getRecentDocuments } from "@/features/document/queries/get-recent-documents";
import { getWorkspaceDocuments } from "@/features/document/queries/get-workspace-documents";
import { getWorkspaceActivity } from "@/features/notification/queries/get-workspace-activity";
import { getTask } from "@/features/task/queries/get-task";
import { getWorkspaceTasks } from "@/features/task/queries/get-workspace-tasks";
import { getPublicWorkspaces } from "@/features/workspace/queries/get-public-workspaces";
import { getWorkspaceMembers } from "@/features/workspace/queries/get-workspace-members";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { getWorkspacesForUser } from "@/features/workspace/queries/get-workspaces";
import { makeTask } from "@/test/factories";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/session", () => ({ requireUserId: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));

const row = {
    id: "r1",
    workspaceId: "w1",
    title: "Secret",
    body: "Secret",
    subject: "Secret",
    detail: null,
    content: Buffer.from("Secret"),
    createdAt: new Date(1),
    updatedAt: new Date(2),
    lastReadAt: new Date(3),
    role: "MEMBER",
    user: { id: "user-1234", name: null, image: null },
    author: { id: "user-1234", name: null, image: null },
    actor: null,
    attachmentUrl: null,
    attachmentName: null,
    attachmentType: null,
    attachmentSize: null,
};

/** The caller's membership; null is an outsider of this private workspace. */
function callerIs(role: string | null) {
    db.workspaceMember.findFirst.mockResolvedValue(role && { id: "m1", role });
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    callerIs("GUEST");
    db.workspace.findUnique.mockResolvedValue({
        id: "w1",
        visibility: "PRIVATE",
        members: [],
        title: "Secret",
    });
    db.task.findUnique.mockResolvedValue(makeTask({ title: "Secret" }));
    db.task.findMany.mockResolvedValue([makeTask({ title: "Secret" })]);
    db.document.findFirst.mockResolvedValue(row);
    for (const model of [
        db.document,
        db.message,
        db.chatReadCursor,
        db.workspaceMember,
        db.notification,
        db.activityEvent,
    ]) {
        model.findMany.mockResolvedValue([row]);
    }
});

// Pages could forget their own check, so every read makes it again.
const READS: [string, () => Promise<unknown>][] = [
    ["the workspace", () => getWorkspace("w1")],
    ["its members", () => getWorkspaceMembers("w1")],
    ["a document", () => getDocument("w1", "d1")],
    ["its documents", () => getWorkspaceDocuments("w1")],
    ["a task", () => getTask("t1")],
    ["its tasks", () => getWorkspaceTasks("w1")],
    ["its messages", () => getWorkspaceMessages("w1")],
    ["who read them", () => getChatReadReceipts("w1")],
    ["its activity", () => getActivityEvents("w1")],
    ["its activity stream", () => getActivityEventsForUser("u1", "w1")],
    ["its notifications", () => getWorkspaceActivity("w1")],
];

const isEmpty = (value: unknown) =>
    value === null || (Array.isArray(value) && value.length === 0);

describe.each(READS)("reading %s", (name, read) => {
    it("works for a guest", async () => {
        expect(isEmpty(await read())).toBe(false);
    });

    it("gives an outsider nothing", async () => {
        callerIs(null);
        expect(isEmpty(await read())).toBe(true);
    });

    // The stream is told who the caller is, after `auth()` has run.
    if (name !== "its activity stream") {
        it("gives a signed-out visitor nothing", async () => {
            signOutSession();
            expect(isEmpty(await read())).toBe(true);
        });
    }
});

it("limits what each list reads to the workspace asked for", async () => {
    for (const [, read] of READS) await read();
    for (const model of [
        db.document,
        db.message,
        db.chatReadCursor,
        db.workspaceMember,
        db.notification,
        db.activityEvent,
        db.task,
    ]) {
        for (const [query] of model.findMany.mock.calls) {
            expect(query.where).toMatchObject({ workspaceId: "w1" });
        }
    }
    expect(db.document.findFirst.mock.calls[0][0].where).toEqual({
        id: "d1",
        workspaceId: "w1",
    });
    expect(db.notification.findMany.mock.calls[0][0].where).toEqual({
        workspaceId: "w1",
        recipientId: "u1",
    });
});

describe("getDocument", () => {
    it("hands the saved state to the editor as base64", async () => {
        const document = await getDocument("w1", "d1");
        expect(document?.contentBase64).toBe(
            Buffer.from("Secret").toString("base64"),
        );
        expect(document).not.toHaveProperty("content");
    });

    it("copes with a document never edited, and one that is gone", async () => {
        db.document.findFirst.mockResolvedValue({ ...row, content: null });
        expect((await getDocument("w1", "d1"))?.contentBase64).toBeNull();
        db.document.findFirst.mockResolvedValue(null);
        expect(await getDocument("w1", "d1")).toBeNull();
    });
});

it("shows the newest messages, oldest first", async () => {
    // As the database answers: newest first, so the limit keeps the latest.
    db.message.findMany.mockResolvedValue([
        { ...row, id: "new" },
        { ...row, id: "old" },
    ]);
    const messages = await getWorkspaceMessages("w1", 2);
    expect(messages.map(({ id }) => id)).toEqual(["old", "new"]);
    expect(db.message.findMany.mock.calls[0][0]).toMatchObject({
        orderBy: { createdAt: "desc" },
        take: 2,
    });
    expect(messages[0].author.name).toBe("Unnamed member 1234");
});

it("lists read receipts of people who are still members", async () => {
    expect(await getChatReadReceipts("w1")).toEqual([
        {
            user: { id: "user-1234", name: "Unnamed member 1234", image: null },
            lastReadAt: new Date(3).toISOString(),
        },
    ]);
    expect(
        db.chatReadCursor.findMany.mock.calls[0][0].where.user.workspaces.some,
    ).toEqual({ workspaceId: "w1", role: { in: ["ADMIN", "MEMBER"] } });
});

it("finds no task that is gone", async () => {
    db.task.findUnique.mockResolvedValue(null);
    expect(await getTask("t1")).toBeNull();
});

it("finds recent documents only in the caller's workspaces", async () => {
    expect(await getRecentDocuments(3)).toHaveLength(1);
    expect(db.document.findMany.mock.calls[0][0]).toMatchObject({
        where: { workspace: { members: { some: { userId: "u1" } } } },
        take: 3,
    });
    signOutSession();
    expect(await getRecentDocuments()).toEqual([]);
});

it("lists the workspaces of the caller, and none when signed out", async () => {
    db.workspace.findMany.mockResolvedValue([]);
    await getWorkspacesForUser();
    expect(db.workspace.findMany.mock.calls[0][0].where).toEqual({
        members: { some: { userId: "u1" } },
    });
    signOutSession();
    expect(await getWorkspacesForUser()).toEqual([]);
    expect(db.workspace.findMany).toHaveBeenCalledTimes(1);
});

describe("getPublicWorkspaces", () => {
    beforeEach(() => {
        db.workspace.findMany.mockResolvedValue([{ id: "w1" }]);
        db.workspace.count.mockResolvedValue(13);
    });

    it("pages through public workspaces only", async () => {
        expect(await getPublicWorkspaces({ page: 3 })).toMatchObject({
            totalCount: 13,
            totalPages: 3,
            currentPage: 3,
        });
        expect(db.workspace.findMany.mock.calls[0][0]).toMatchObject({
            where: { visibility: "PUBLIC" },
            skip: 12,
            take: 6,
        });
    });

    it.each([4, 2_000_000_000, 1e20, Infinity])(
        "shows the last page for page %p",
        async (page) => {
            expect(await getPublicWorkspaces({ page })).toMatchObject({
                currentPage: 3,
            });
            expect(db.workspace.findMany.mock.calls[0][0].skip).toBe(12);
        },
    );

    it.each([
        ["_", "\\_"],
        ["100%", "100\\%"],
        ["a\\b", "a\\\\b"],
        ["a\0b", "ab"],
    ])("searches for %j literally", async (query, contains) => {
        await getPublicWorkspaces({ query });
        const where = {
            visibility: "PUBLIC",
            name: { contains, mode: "insensitive" },
        };
        expect(db.workspace.count).toHaveBeenCalledWith({ where });
        expect(db.workspace.findMany.mock.calls[0][0]).toMatchObject({ where });
    });

    it("orders workspaces made at the same time by id", async () => {
        await getPublicWorkspaces();
        expect(db.workspace.findMany.mock.calls[0][0].orderBy).toEqual([
            { createdAt: "desc" },
            { id: "desc" },
        ]);
    });

    it("counts what it searches", async () => {
        db.workspace.count.mockResolvedValue(0);
        expect(
            await getPublicWorkspaces({ query: " pit ", page: -1 }),
        ).toMatchObject({ totalPages: 1, currentPage: 1 });
        const where = {
            visibility: "PUBLIC",
            name: { contains: "pit", mode: "insensitive" },
        };
        expect(db.workspace.count).toHaveBeenCalledWith({ where });
        expect(db.workspace.findMany.mock.calls[0][0]).toMatchObject({
            where,
            skip: 0,
        });
    });
});
