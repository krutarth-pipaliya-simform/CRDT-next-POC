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
        mockDb.task.findFirst.mockResolvedValue(null);
        expect(await drop()).toBe(10);
    });

    it("goes between the card that has it and the next one", async () => {
        mockDb.task.findFirst
            .mockResolvedValueOnce({ id: "t2" })
            .mockResolvedValueOnce({ position: 20 });
        expect(await drop()).toBe(15);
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
