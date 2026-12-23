import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn().mockResolvedValue("MEMBER"),
}));

const NOW = new Date("2026-12-22T12:00:00.000Z");

beforeEach(() => {
    resetDb();
    jest.useFakeTimers({ now: NOW });
    db.document.findMany.mockResolvedValue([]);
    db.message.findMany.mockResolvedValue([]);
    db.workspaceMember.findMany.mockResolvedValue([]);
});

afterEach(() => jest.useRealTimers());

it("dates completions by completedAt, not by the last edit", async () => {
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
