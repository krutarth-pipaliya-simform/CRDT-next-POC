import { createTaskAction } from "@/features/task/actions/create-task";
import { moveTaskAction } from "@/features/task/actions/move-task";
import { updateTaskAction } from "@/features/task/actions/update-task";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn().mockResolvedValue("MEMBER"),
    getWorkspaceRoleForUser: jest.fn().mockResolvedValue("MEMBER"),
}));
jest.mock("@/features/activity/lib/record-activity", () => ({
    recordActivity: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));

const NOW = new Date("2026-12-22T12:00:00.000Z");
const EARLIER = new Date("2026-11-01T09:00:00.000Z");

/** The row the action reads before writing. */
function stored(status: string, completedAt: Date | null) {
    db.task.findUnique.mockResolvedValue({
        id: "t1",
        workspaceId: "w1",
        status,
        completedAt,
        assignee: null,
    });
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.useFakeTimers({ now: NOW });
    db.task.create.mockResolvedValue({ id: "t1", title: "T", assignee: null });
    db.task.update.mockResolvedValue({ id: "t1", title: "T", assignee: null });
});

afterEach(() => jest.useRealTimers());

describe("completedAt on create", () => {
    it.each([
        ["DONE", NOW],
        ["TODO", null],
    ])("a task created in %s", async (status, completedAt) => {
        await createTaskAction({ workspaceId: "w1", title: "T", status });
        expect(db.task.create.mock.calls[0][0].data).toMatchObject({
            status,
            completedAt,
        });
    });
});

describe.each([
    [
        "move",
        (status: string) =>
            moveTaskAction({ taskId: "t1", status, position: 1 }),
    ],
    ["update", (status: string) => updateTaskAction({ taskId: "t1", status })],
])("completedAt on %s", (_name, write) => {
    it.each([
        ["enters DONE", "REVIEW", null, "DONE", NOW],
        // An older app version reopens a task without clearing its date.
        ["enters DONE with a stale date", "TODO", EARLIER, "DONE", NOW],
        ["stays in DONE", "DONE", EARLIER, "DONE", EARLIER],
        ["leaves DONE", "DONE", EARLIER, "TODO", null],
        ["moves between open columns", "TODO", null, "REVIEW", null],
    ])("when a task %s", async (_case, from, before, to, after) => {
        stored(from, before);
        await write(to);

        expect(db.task.findUnique.mock.calls[0][0].select).toHaveProperty(
            "completedAt",
            true,
        );
        expect(db.task.update.mock.calls[0][0].data).toMatchObject({
            status: to,
            completedAt: after,
        });
    });
});

it("leaves completedAt alone when an update does not set the status", async () => {
    stored("DONE", EARLIER);
    await updateTaskAction({ taskId: "t1", title: "Renamed" });
    expect(db.task.update.mock.calls[0][0].data).toEqual({ title: "Renamed" });
});
