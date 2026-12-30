import { Prisma } from "@prisma/client";

import { forgetActivity } from "@/features/activity/lib/record-activity";
import { forgetNotifications } from "@/features/notification/lib/notify";
import { createTaskAction } from "@/features/task/actions/create-task";
import { deleteTaskAction } from "@/features/task/actions/delete-task";
import { moveTaskAction } from "@/features/task/actions/move-task";
import { setTaskPriorityAction } from "@/features/task/actions/set-task-priority";
import { updateTaskAction } from "@/features/task/actions/update-task";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { makeTask } from "@/test/factories";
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

const published = jest.fn();
let stop = () => {};

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    db.task.findUnique.mockResolvedValue(makeTask());
    db.task.update.mockResolvedValue(makeTask());
    db.task.findMany.mockResolvedValue([]);
    published.mockReset();
    stop = boardBus.subscribe("w1", published);
});
afterEach(() => stop());

const WRITES: [string, () => Promise<{ success: boolean }>][] = [
    [
        "move",
        () =>
            moveTaskAction({
                taskId: "t1",
                userId: "u1",
                status: "DONE",
                position: 1,
            }),
    ],
    [
        "update",
        () => updateTaskAction({ taskId: "t1", userId: "u1", title: "New" }),
    ],
    [
        "priority",
        () =>
            setTaskPriorityAction({
                taskId: "t1",
                userId: "u1",
                priority: "HIGH",
            }),
    ],
    ["delete", () => deleteTaskAction({ taskId: "t1", userId: "u1" })],
];

describe.each(WRITES)("%s", (_name, write) => {
    it("tells open boards, once it is saved", async () => {
        expect((await write()).success).toBe(true);
        expect(published.mock.calls).toEqual([[{ taskId: "t1" }]]);
    });

    it.each(["GUEST" as const, null])("refuses the role %s", async (role) => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(role);
        expect((await write()).success).toBe(false);
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(published).not.toHaveBeenCalled();
    });

    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect((await write()).success).toBe(false);
        expect(db.task.findUnique).not.toHaveBeenCalled();
    });

    it("refuses a page someone else opened, before reading anything", async () => {
        signInAs("u2");
        expect(await write()).toMatchObject({
            success: false,
            code: "other_user",
        });
        expect(db.task.findUnique).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(published).not.toHaveBeenCalled();
    });

    it("says when the task is gone", async () => {
        db.task.findUnique.mockResolvedValue(null);
        expect(await write()).toMatchObject({ code: "NOT_FOUND" });
        expect(published).not.toHaveBeenCalled();
    });

    it("holds the board lock while it writes", async () => {
        await write();
        const [lock] = db.$executeRaw.mock.invocationCallOrder;
        const [saved] = [
            ...db.task.update.mock.invocationCallOrder,
            ...db.task.delete.mock.invocationCallOrder,
        ];
        expect(lock).toBeLessThan(saved);
    });

    it("says when the task went away just before the write", async () => {
        db.task.findUnique
            .mockResolvedValueOnce(makeTask())
            .mockResolvedValue(null);
        db.task.delete.mockImplementation(() =>
            Promise.reject(
                new Prisma.PrismaClientKnownRequestError("gone", {
                    code: "P2025",
                    clientVersion: "test",
                }),
            ),
        );
        expect(await write()).toMatchObject({ code: "NOT_FOUND" });
        expect(db.task.update).not.toHaveBeenCalled();
        expect(published).not.toHaveBeenCalled();
    });
});

describe("into a gap that is used up", () => {
    const top = makeTask({ id: "top", position: 1024 });
    const crowded = makeTask({ id: "x-crowded", position: 1024 });

    it("a move goes between its neighbours and says who made room", async () => {
        const after = makeTask({ id: "x-crowded", position: 3072 });
        db.task.findMany
            .mockResolvedValueOnce([crowded, top])
            .mockResolvedValueOnce([after]);
        const result = await moveTaskAction({
            taskId: "t1",
            userId: "u1",
            status: "TODO",
            position: 1024,
            aboveId: "top",
        });
        expect(db.task.update.mock.calls[0][0].data.position).toBe(2048);
        expect(result).toMatchObject({ success: true, shifted: [after] });
        expect(published.mock.calls).toEqual([
            [{ taskId: "t1", shiftedIds: ["x-crowded"] }],
        ]);
    });

    it("a status change makes room as well", async () => {
        db.task.findMany.mockResolvedValue([
            top,
            { ...crowded, position: 1024 + 2 ** -20 },
        ]);
        db.task.findUnique.mockResolvedValue(
            makeTask({ status: "TODO", position: 1024 }),
        );
        await updateTaskAction({ taskId: "t1", userId: "u1", status: "DONE" });
        expect(db.task.update.mock.calls[0][0].data.position).toBe(2048);
        expect(published.mock.calls).toEqual([
            [{ taskId: "t1", shiftedIds: ["x-crowded"] }],
        ]);
    });
});

// Open boards ignore a task that is not newer than the one they show.
it.each([
    ["move", 0, { status: "DONE", position: 1 }],
    ["update", 1, { title: "New" }],
    ["priority", 2, { priority: "HIGH" }],
])(
    "%s saves the change, later than a write from a faster clock",
    async (_name, index, change) => {
        const ahead = new Date(Date.now() + 60_000);
        db.task.findUnique.mockResolvedValue(makeTask({ updatedAt: ahead }));
        await WRITES[index][1]();
        const [{ where, data }] = db.task.update.mock.calls[0];
        expect(where).toEqual({ id: "t1" });
        expect(data).toMatchObject(change);
        expect(data.updatedAt.getTime()).toBeGreaterThan(ahead.getTime());
    },
);

it("deletes the task, its activity and its notifications in the locked transaction", async () => {
    // Its own client, so a query outside the transaction is seen.
    const tx = { $executeRaw: jest.fn(), task: { delete: jest.fn() } };
    db.$transaction.mockImplementation((run) => run(tx));
    expect(await deleteTaskAction({ taskId: "t1", userId: "u1" })).toEqual({
        success: true,
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.task.delete).toHaveBeenCalledWith({ where: { id: "t1" } });
    expect(db.task.delete).not.toHaveBeenCalled();
    for (const forget of [forgetActivity, forgetNotifications]) {
        expect(jest.mocked(forget).mock.calls).toEqual([["w1", "t1", tx]]);
        // In this order, or a row being written right now would stay.
        expect(tx.task.delete.mock.invocationCallOrder[0]).toBeLessThan(
            jest.mocked(forget).mock.invocationCallOrder[0],
        );
    }
});

describe("updateTaskAction with a base", () => {
    it("writes only the sent field and keeps a teammate's other edits", async () => {
        db.task.findUnique.mockResolvedValue(
            makeTask({ title: "Theirs", priority: "URGENT" }),
        );
        const result = await updateTaskAction({
            taskId: "t1",
            userId: "u1",
            description: "Mine",
            base: { description: "" },
        });
        expect(result.success).toBe(true);
        expect(db.task.update.mock.calls[0][0].data).toEqual({
            description: "Mine",
        });
    });

    it("writes nothing when someone else changed the same field", async () => {
        const current = makeTask({ title: "Theirs" });
        db.task.findUnique.mockResolvedValue(current);
        const result = await updateTaskAction({
            taskId: "t1",
            userId: "u1",
            title: "Mine",
            description: "Mine too",
            base: { title: "Write docs", description: "" },
        });
        expect(result).toMatchObject({
            success: false,
            code: "CONFLICT",
            fields: ["title"],
            current,
        });
        expect(db.task.update).not.toHaveBeenCalled();
        expect(published).not.toHaveBeenCalled();
    });

    it("replaces the other version once the person has seen it", async () => {
        db.task.findUnique.mockResolvedValue(makeTask({ title: "Theirs" }));
        const result = await updateTaskAction({
            taskId: "t1",
            userId: "u1",
            title: "Mine",
            base: { title: "Theirs" },
        });
        expect(result.success).toBe(true);
    });
});

it("creates nothing for a page someone else opened", async () => {
    signInAs("u2");
    expect(
        await createTaskAction({ workspaceId: "w1", userId: "u1", title: "T" }),
    ).toMatchObject({ success: false, code: "other_user" });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
});
