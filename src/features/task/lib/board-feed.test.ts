import { subscribeBoardFeed } from "@/features/task/lib/board-feed";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { reportError } from "@/lib/report-error";
import type { SseFeed } from "@/lib/sse-stream";
import { boardFrameSchema } from "@/schemas/task";
import { makeTask } from "@/test/factories";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRoleForUser: jest.fn(),
}));

const role = jest.mocked(getWorkspaceRoleForUser);
const settle = () => new Promise((resolve) => setImmediate(resolve));

let feed: SseFeed | null = null;
function open() {
    const channel = { send: jest.fn(), close: jest.fn(() => feed?.stop()) };
    feed = subscribeBoardFeed(channel, "u1", "w1");
    return channel;
}

beforeEach(() => {
    resetDb();
    role.mockReset().mockResolvedValue("GUEST");
    db.task.findMany.mockResolvedValue([makeTask()]);
});
afterEach(() => feed?.stop());

describe("subscribeBoardFeed", () => {
    it("opens with the whole board, then sends each change", async () => {
        const channel = open();
        await settle();
        expect(channel.send.mock.calls).toEqual([
            ["role", { role: "GUEST" }],
            ["board", { tasks: [makeTask()] }],
        ]);

        boardBus.publish("w1", { taskId: "t1" });
        await settle();
        expect(channel.send).toHaveBeenLastCalledWith("tasks", {
            tasks: [makeTask()],
            removedIds: [],
        });
        expect(db.task.findMany.mock.calls[1][0].where).toEqual({
            workspaceId: "w1",
            id: { in: ["t1"] },
        });
    });

    it("sends a card and those that made room for it in one frame", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        boardBus.publish("w1", { taskId: "t1", shiftedIds: ["t2", "t3"] });
        await settle();
        expect(channel.send).toHaveBeenCalledTimes(1);
        expect(db.task.findMany.mock.calls[1][0].where.id).toEqual({
            in: ["t1", "t2", "t3"],
        });
    });

    it("reports a task that is gone as removed", async () => {
        const channel = open();
        await settle();
        db.task.findMany.mockResolvedValue([]);
        boardBus.publish("w1", { taskId: "t1" });
        await settle();
        expect(channel.send).toHaveBeenLastCalledWith("tasks", {
            tasks: [],
            removedIds: ["t1"],
        });
    });

    it("sends no task to someone who lost access, and ends itself only", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        role.mockResolvedValue(null);

        boardBus.publish("w1", { taskId: "t1" });
        await settle();
        expect(channel.send.mock.calls).toEqual([
            ["revoked", { workspaceId: "w1" }],
        ]);
        expect(channel.close).not.toHaveBeenCalled();
        expect(boardBus.subscriberCount("w1")).toBe(0);
    });

    it("checks access on request, without reading tasks", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        // A failed check is not a revocation.
        role.mockRejectedValueOnce(new Error("down"));
        feed?.recheck();
        await settle();
        feed?.recheck();
        await settle();
        expect(channel.send).not.toHaveBeenCalled();
        expect(channel.close).not.toHaveBeenCalled();
        expect(db.task.findMany).toHaveBeenCalledTimes(1);

        role.mockResolvedValue(null);
        feed?.recheck();
        await settle();
        expect(channel.send).toHaveBeenCalledWith("revoked", {
            workspaceId: "w1",
        });
        expect(boardBus.subscriberCount("w1")).toBe(0);
    });

    it("sends a change that came during a failed check at once", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        role.mockRejectedValueOnce(new Error("down"));
        feed?.recheck();
        boardBus.publish("w1", { taskId: "t1" });
        await settle();
        expect(channel.send.mock.calls).toEqual([
            ["tasks", { tasks: [makeTask()], removedIds: [] }],
        ]);
        expect(channel.close).not.toHaveBeenCalled();
    });

    it("gives up, rather than try again and again, when that fails too", async () => {
        const channel = open();
        await settle();
        const asked = role.mock.calls.length;
        role.mockRejectedValue(new Error("down"));
        feed?.recheck();
        boardBus.publish("w1", { taskId: "t1" });
        await settle();
        expect(role).toHaveBeenCalledTimes(asked + 2);
        expect(channel.close).toHaveBeenCalledTimes(1);
    });

    it("says when the reader's own role changes, and only then", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        const asked = role.mock.calls.length;
        boardBus.publish("w1", { roleOf: "u2" });
        await settle();
        expect(role).toHaveBeenCalledTimes(asked);

        role.mockResolvedValue("MEMBER");
        boardBus.publish("w1", { roleOf: "u1" });
        await settle();
        // The next heartbeat has nothing new to say.
        feed?.recheck();
        await settle();
        expect(channel.send.mock.calls).toEqual([["role", { role: "MEMBER" }]]);
        expect(db.task.findMany).toHaveBeenCalledTimes(1);
    });

    it("ignores other workspaces", async () => {
        const channel = open();
        await settle();
        channel.send.mockClear();
        boardBus.publish("w2", { taskId: "t1" });
        await settle();
        expect(channel.send).not.toHaveBeenCalled();
    });

    it("reads again for a change that arrives during a read", async () => {
        const channel = open();
        // The board is still being read.
        boardBus.publish("w1", { taskId: "t1" });
        boardBus.publish("w1", { taskId: "t2" });
        await settle();
        expect(channel.send.mock.calls.map(([event]) => event)).toEqual([
            "role",
            "board",
            "tasks",
        ]);
        expect(db.task.findMany.mock.calls[1][0].where.id).toEqual({
            in: ["t1", "t2"],
        });
    });

    it("ends the stream when a read fails, so the client starts over", async () => {
        db.task.findMany.mockRejectedValue(new Error("down"));
        const channel = open();
        await settle();
        expect(channel.close).toHaveBeenCalled();
        expect(reportError).toHaveBeenCalled();
    });

    it("asks for no email address, and the client reads the frame", async () => {
        open();
        await settle();
        expect(JSON.stringify(db.task.findMany.mock.calls)).not.toContain(
            "email",
        );
        const frame = JSON.parse(JSON.stringify({ tasks: [makeTask()] }));
        expect(boardFrameSchema.parse(frame).tasks).toEqual([makeTask()]);
    });
});
