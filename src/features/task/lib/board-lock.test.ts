import {
    freePosition,
    laterThan,
    withBoardLock,
} from "@/features/task/lib/board-lock";
import { db } from "@/lib/db";
import { db as mockDb, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

beforeEach(() => resetDb());

describe("withBoardLock", () => {
    it("takes the lock before the write runs", async () => {
        const order: string[] = [];
        mockDb.$executeRaw.mockImplementation(async () => order.push("lock"));
        await withBoardLock("w1", async () => order.push("write"));
        expect(order).toEqual(["lock", "write"]);
        expect(mockDb.$executeRaw.mock.calls[0]).toContain("board:w1");
    });
});

describe("freePosition", () => {
    const drop = () =>
        freePosition(db, {
            workspaceId: "w1",
            taskId: "t1",
            status: "TODO",
            position: 10,
        });

    it("keeps a position nobody has", async () => {
        mockDb.task.findMany.mockResolvedValue([]);
        expect(await drop()).toEqual({ position: 10 });
        expect(mockDb.$executeRaw).not.toHaveBeenCalled();
    });

    it("goes between the card that has it and the next one", async () => {
        mockDb.task.findMany.mockResolvedValue([
            { id: "t3", position: 20 },
            { id: "t2", position: 10 },
        ]);
        expect(await drop()).toEqual({ position: 15 });
    });

    it("moves the cards below down when there is no room", async () => {
        mockDb.task.findMany.mockResolvedValue([
            { id: "t2", position: 10 },
            { id: "t3", position: 10 + 2 ** -40 },
        ]);
        expect(await drop()).toEqual({ position: 1034, shiftedIds: ["t3"] });
        const [, ids, positions] = mockDb.$executeRaw.mock.calls[0];
        expect([ids, positions]).toEqual([["t3"], [2058]]);
    });
});

describe("laterThan", () => {
    it("leaves the timestamp to Prisma, unless the last write is ahead", () => {
        expect(laterThan({ updatedAt: new Date(0) })).toEqual({});
        const ahead = new Date(Date.now() + 60_000);
        expect(laterThan({ updatedAt: ahead })).toEqual({
            updatedAt: new Date(ahead.getTime() + 1),
        });
    });
});
