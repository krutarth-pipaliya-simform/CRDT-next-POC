/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";

import ActivityPage from "@/app/(dashboard)/[workspaceId]/activity/page";
import ChatPage from "@/app/(dashboard)/[workspaceId]/chat/page";
import DocumentPage from "@/app/(dashboard)/[workspaceId]/documents/[documentId]/page";
import DocumentsPage from "@/app/(dashboard)/[workspaceId]/documents/page";
import WorkspaceLayout from "@/app/(dashboard)/[workspaceId]/layout";
import SettingsLayout from "@/app/(dashboard)/[workspaceId]/settings/layout";
import MembersPage from "@/app/(dashboard)/[workspaceId]/settings/members/page";
import SettingsPage from "@/app/(dashboard)/[workspaceId]/settings/page";
import TasksPage from "@/app/(dashboard)/[workspaceId]/tasks/page";
import { getActivityEvents } from "@/features/activity/queries/get-activity-events";
import { getChatReadReceipts } from "@/features/chat/queries/get-chat-read-receipts";
import { getWorkspaceMessages } from "@/features/chat/queries/get-workspace-messages";
import { getCollabTicketAction } from "@/features/collab/actions/get-collab-ticket";
import { getDocument } from "@/features/document/queries/get-document";
import { getWorkspaceDocuments } from "@/features/document/queries/get-workspace-documents";
import { getWorkspaceActivity } from "@/features/notification/queries/get-workspace-activity";
import { getWorkspaceTasks } from "@/features/task/queries/get-workspace-tasks";
import {
    getWorkspaceRole,
    verifyWorkspaceRole,
} from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { getWorkspaceMembers } from "@/features/workspace/queries/get-workspace-members";
import type { WorkspaceRole } from "@/schemas/workspace";
import { makeNotificationPayload, makeTask } from "@/test/factories";
import { auth, signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

/** What the page passed to each of its (heavy, separately tested) parts. */
const passed: Record<string, Record<string, unknown>> = {};
function mockPart(name: string) {
    return function Part(props: Record<string, unknown>) {
        passed[name] = props;
        return <p>{name}</p>;
    };
}

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("NOT_FOUND");
    },
    redirect: (url: string) => {
        throw new Error(`REDIRECT:${url}`);
    },
    usePathname: () => "/w1",
}));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
    verifyWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace", () => ({
    getWorkspace: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace-members", () => ({
    getWorkspaceMembers: jest.fn(),
}));
jest.mock("@/features/activity/queries/get-activity-events", () => ({
    getActivityEvents: jest.fn(),
}));
jest.mock("@/features/notification/queries/get-workspace-activity", () => ({
    getWorkspaceActivity: jest.fn(),
}));
jest.mock("@/features/chat/queries/get-chat-read-receipts", () => ({
    getChatReadReceipts: jest.fn(),
}));
jest.mock("@/features/chat/queries/get-workspace-messages", () => ({
    getWorkspaceMessages: jest.fn(),
}));
jest.mock("@/features/collab/actions/get-collab-ticket", () => ({
    getCollabTicketAction: jest.fn(),
}));
jest.mock("@/features/document/queries/get-document", () => ({
    getDocument: jest.fn(),
}));
jest.mock("@/features/document/queries/get-workspace-documents", () => ({
    getWorkspaceDocuments: jest.fn(),
}));
jest.mock("@/features/task/queries/get-workspace-tasks", () => ({
    getWorkspaceTasks: jest.fn(),
}));
jest.mock("@/features/activity/components/team-activity-feed", () => ({
    TeamActivityFeed: mockPart("team"),
}));
jest.mock("@/features/notification/components/activity-feed", () => ({
    ActivityFeed: mockPart("inbox"),
}));
jest.mock("@/features/chat/components/chat-panel", () => ({
    ChatPanel: mockPart("chat"),
}));
jest.mock("@/features/document/components/editor-wrapper", () => ({
    CollaborativeEditor: mockPart("editor"),
}));
jest.mock("@/features/document/components/document-list", () => ({
    DocumentList: mockPart("documents"),
}));
jest.mock("@/features/task/components/kanban-board", () => ({
    KanbanBoard: mockPart("board"),
}));
jest.mock("@/components/layout/workspace-nav", () => ({
    WorkspaceNav: mockPart("nav"),
}));
jest.mock("@/components/layout/sentry-scope", () => ({
    SentryScope: () => null,
}));
jest.mock("@/features/workspace/components/settings-nav", () => ({
    SettingsNav: mockPart("settings-nav"),
}));
jest.mock("@/features/workspace/components/members-list", () => ({
    MembersList: mockPart("members"),
}));
jest.mock("@/features/workspace/components/invite-section", () => ({
    InviteSection: mockPart("invite"),
}));
jest.mock("@/features/workspace/components/update-workspace-form", () => ({
    UpdateWorkspaceForm: mockPart("form"),
}));
jest.mock("@/features/workspace/components/leave-workspace-button", () => ({
    LeaveWorkspaceButton: mockPart("leave"),
}));
jest.mock("@/features/workspace/components/delete-workspace-button", () => ({
    DeleteWorkspaceButton: mockPart("delete"),
}));

type Page = (props: never) => Promise<ReactElement>;
const open = (page: Page) =>
    page({
        params: Promise.resolve({ workspaceId: "w1", documentId: "d1" }),
        children: <p>child</p>,
    } as never);
const show = async (page: Page) => render(await open(page));

const as = (role: WorkspaceRole) => {
    jest.mocked(verifyWorkspaceRole).mockResolvedValue(role);
    jest.mocked(getWorkspaceRole).mockResolvedValue(role);
};
const ada = { id: "u1", name: null, email: "ada@x.co", image: null };
const reads = [
    getWorkspace,
    getWorkspaceMembers,
    getActivityEvents,
    getWorkspaceActivity,
    getChatReadReceipts,
    getWorkspaceMessages,
    getCollabTicketAction,
    getDocument,
    getWorkspaceDocuments,
    getWorkspaceTasks,
];

beforeEach(() => {
    resetDb();
    signInAs("u1");
    as("MEMBER");
    for (const read of reads) jest.mocked(read).mockResolvedValue([] as never);
    jest.mocked(getCollabTicketAction).mockResolvedValue({
        success: true,
        data: { token: "t" },
    } as never);
    jest.mocked(getDocument).mockResolvedValue({ id: "d1" } as never);
    jest.mocked(getWorkspace).mockResolvedValue({
        id: "w1",
        name: "Pit wall",
        visibility: "PUBLIC",
        members: [{ userId: "u1", user: ada }],
    } as never);
});

const EVERYONE = ["ADMIN", "MEMBER", "GUEST"];
const PAGES: [string, Page, string[]][] = [
    ["activity", ActivityPage, EVERYONE],
    ["chat", ChatPage, EVERYONE],
    ["documents", DocumentsPage, EVERYONE],
    ["a document", DocumentPage, EVERYONE],
    ["tasks", TasksPage, EVERYONE],
    ["the workspace layout", WorkspaceLayout, EVERYONE],
    ["settings", SettingsPage, ["ADMIN"]],
    ["the settings layout", SettingsLayout, ["ADMIN"]],
    ["members", MembersPage, ["ADMIN"]],
];

it.each(PAGES)(
    "%s reads nothing for someone refused",
    async (_, page, roles) => {
        jest.mocked(verifyWorkspaceRole).mockRejectedValue(
            new Error("REFUSED"),
        );
        await expect(open(page)).rejects.toThrow("REFUSED");
        expect(verifyWorkspaceRole).toHaveBeenCalledWith("w1", roles);
        for (const read of reads) expect(read).not.toHaveBeenCalled();
    },
);

it.each(PAGES)("%s is not found when it is gone", async (_, page) => {
    jest.mocked(getWorkspace).mockResolvedValue(null);
    jest.mocked(getDocument).mockResolvedValue(null);
    await expect(open(page)).rejects.toThrow("NOT_FOUND");
});

it.each([
    ["ADMIN", true],
    ["MEMBER", true],
    ["GUEST", false],
] as const)("%s may edit or post: %s", async (role, allowed) => {
    as(role);
    await show(TasksPage);
    await show(ChatPage);
    await show(DocumentPage);
    await show(DocumentsPage);
    expect(passed.board.canEdit).toBe(allowed);
    expect(passed.chat.canPost).toBe(allowed);
    expect(passed.editor.canEdit).toBe(allowed);
    expect(passed.documents.userRole).toBe(role);
});

it("offers a visitor of a public workspace to join from its chat", async () => {
    await show(ChatPage);
    expect(passed.chat.canJoin).toBe(false);
    signInAs("visitor");
    await show(ChatPage);
    expect(passed.chat.canJoin).toBe(true);
});

it("still opens without a live connection when no ticket is given", async () => {
    jest.mocked(getCollabTicketAction).mockResolvedValue({
        success: false,
    } as never);
    await show(ChatPage);
    await show(DocumentPage);
    expect(passed.chat.collabTicket).toBeNull();
    expect(passed.editor.collabTicket).toBeNull();
});

it.each([
    ["chat", ChatPage],
    ["a document", DocumentPage],
    ["tasks", TasksPage],
])("%s asks for a login", async (_, page) => {
    signOutSession();
    await expect(open(page as Page)).rejects.toThrow("REDIRECT:/login");
});

it("gives the board its tasks and people", async () => {
    const tasks = [makeTask()];
    jest.mocked(getWorkspaceTasks).mockResolvedValue(tasks);
    await show(TasksPage);
    expect(passed.board).toMatchObject({
        initialTasks: tasks,
        workspaceId: "w1",
        currentUserId: "u1",
    });
});

it("sets the team's activity beside the person's own", async () => {
    const { workspaceId, ...row } = makeNotificationPayload();
    jest.mocked(getWorkspaceActivity).mockResolvedValue([
        { ...row, workspaceId, createdAt: new Date(row.createdAt) },
    ] as never);
    await show(ActivityPage);
    expect(passed.team).toMatchObject({ workspaceId: "w1", initialEvents: [] });
    expect(passed.inbox.initialActivity).toEqual([
        expect.objectContaining({ id: "n1", createdAt: row.createdAt }),
    ]);
});

it("shows the workspace's name and settings to an admin", async () => {
    as("ADMIN");
    await show(SettingsPage);
    expect(passed.form).toMatchObject({
        initialName: "Pit wall",
        initialVisibility: "PUBLIC",
    });
    expect(passed.leave).toMatchObject({
        userRole: "ADMIN",
        currentUserId: "u1",
    });
    await show(MembersPage);
    expect(passed.members).toMatchObject({
        currentUserId: "u1",
        currentUserRole: "ADMIN",
    });
});

describe("the workspace layout", () => {
    it("shows who is here, by a name that is not their address", async () => {
        db.user.findUnique.mockResolvedValue({
            id: "u1",
            status: "BUSY",
            statusChangedAt: new Date(5),
        });
        await show(WorkspaceLayout);
        expect(screen.getByText("child")).toBeInTheDocument();
        expect(passed.nav.presence).toEqual({
            currentUserId: "u1",
            status: "BUSY",
            statusAt: 5,
            ticket: { token: "t" },
        });
        expect(JSON.stringify(passed.nav.members)).not.toContain("@");
    });

    it("leaves presence out for an account that is gone", async () => {
        db.user.findUnique.mockResolvedValue(null);
        await show(WorkspaceLayout);
        expect(passed.nav.presence).toBeUndefined();
    });
});

it("chats and edits under the saved name and picture", async () => {
    auth.mockResolvedValue({
        user: { id: "u1", name: "Old Name", image: "/old.png" },
    });
    db.user.findUnique.mockResolvedValue({
        id: "u1",
        name: "New Name",
        image: "/new.png",
    });
    jest.mocked(getDocument).mockResolvedValue({ id: "d1" } as never);
    const me = { id: "u1", name: "New Name", image: "/new.png" };

    await show(ChatPage);
    expect(passed.chat.currentUser).toEqual(me);
    await show(DocumentPage);
    expect(passed.editor.currentUser).toEqual(me);
});
