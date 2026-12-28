import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";
import { TASK_STATUS_LABELS } from "@/features/task/types";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/session", () => ({ requireUserId: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));

const NOW = new Date("2026-12-22T12:00:00.000Z");

beforeEach(() => {
    resetDb();
    auth.mockReset();
    jest.useFakeTimers({ now: NOW });
    db.document.findMany.mockResolvedValue([]);
    db.message.findMany.mockResolvedValue([]);
});

afterEach(() => jest.useRealTimers());

it("labels an unnamed member without any part of their email", async () => {
    signInAs("outsider");
    db.workspaceMember.findFirst.mockResolvedValue(null);
    db.workspace.findUnique.mockResolvedValue({ visibility: "PUBLIC" });
    db.task.findMany.mockResolvedValue([]);
    db.workspaceMember.findMany.mockResolvedValue([
        {
            id: "m2",
            joinedAt: new Date(0),
            user: { id: "user-1234", name: null, email: "secret@x.co" },
        },
    ]);

    const analytics = await getWorkspaceAnalytics("w1", "7d");

    expect(analytics?.assigneeOptions).toEqual([
        { memberId: "m2", name: "Unnamed member 1234" },
    ]);
    expect(JSON.stringify(analytics)).not.toContain("secret");
});

it("dates completions by completedAt, not by the last edit", async () => {
    signInAs("u1");
    db.workspaceMember.findFirst.mockResolvedValue({ role: "MEMBER" });
    db.workspaceMember.findMany.mockResolvedValue([]);
    const task = {
        status: "DONE",
        priority: "LOW",
        createdAt: new Date("2026-10-01T00:00:00.000Z"),
        updatedAt: NOW,
        assigneeId: null,
    };
    db.task.findMany.mockResolvedValue([
        { ...task, completedAt: new Date("2026-10-05T00:00:00.000Z") },
        { ...task, completedAt: new Date("2026-12-20T23:00:00.000Z") },
    ]);

    const analytics = await getWorkspaceAnalytics("w1", "7d");

    const completed = analytics?.activity
        .filter((point) => point.tasksCompleted > 0)
        .map((point) => [point.date, point.tasksCompleted]);
    expect(completed).toEqual([["2026-12-20", 1]]);
    expect(analytics?.totals.tasksDone).toBe(2);
});

it("does not count a reopened task that kept its completedAt", async () => {
    signInAs("u1");
    db.workspaceMember.findFirst.mockResolvedValue({ role: "MEMBER" });
    db.workspaceMember.findMany.mockResolvedValue([]);
    db.task.findMany.mockResolvedValue([
        {
            status: "TODO",
            priority: "LOW",
            createdAt: new Date("2026-10-01T00:00:00.000Z"),
            completedAt: new Date("2026-12-20T23:00:00.000Z"),
            assigneeId: null,
        },
    ]);

    const analytics = await getWorkspaceAnalytics("w1", "7d");

    expect(analytics?.activity.some((point) => point.tasksCompleted > 0)).toBe(
        false,
    );
});

it("calls the columns what the board calls them", async () => {
    signInAs("u1");
    db.workspaceMember.findFirst.mockResolvedValue({ role: "MEMBER" });
    db.workspaceMember.findMany.mockResolvedValue([]);
    db.task.findMany.mockResolvedValue([]);
    const analytics = await getWorkspaceAnalytics("w1", "7d");
    expect(analytics?.statusBreakdown.map((slice) => slice.label)).toEqual(
        Object.values(TASK_STATUS_LABELS),
    );
});
