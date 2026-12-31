import {
    forgetNotifications,
    notify,
} from "@/features/notification/lib/notify";
import { queuePush } from "@/features/push/lib/send-push";
import { notificationBus } from "@/lib/notification-bus";
import { reportError } from "@/lib/report-error";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/push/lib/send-push", () => ({ queuePush: jest.fn() }));

const BASE = {
    type: "MENTION",
    title: "You were mentioned",
    workspaceId: "w1",
} as const;

function createdRow(recipientId: string) {
    return {
        id: `n-${recipientId}`,
        type: "MENTION",
        title: "You were mentioned",
        body: null,
        href: null,
        workspaceId: "w1",
        readAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        actorId: "actor",
        recipientId,
    };
}

beforeEach(() => {
    resetDb();
});

describe("notify", () => {
    it("notifies every workspace member except the excluded actor", async () => {
        db.workspaceMember.findMany.mockResolvedValue([
            { userId: "actor" },
            { userId: "u1" },
            { userId: "u2" },
            { userId: "u1" },
        ]);
        db.user.findUnique.mockResolvedValue({
            id: "actor",
            name: "A",
            image: null,
        });
        db.notification.createManyAndReturn.mockResolvedValue([
            createdRow("u1"),
            createdRow("u2"),
        ]);

        await notify({ ...BASE, actorId: "actor", excludeUserIds: ["actor"] });

        const data =
            db.notification.createManyAndReturn.mock.calls[0]?.[0].data;
        expect(
            data.map((row: { recipientId: string }) => row.recipientId),
        ).toEqual(["u1", "u2"]);
        expect(data[0]).toMatchObject({
            type: "MENTION",
            body: null,
            href: null,
            actorId: "actor",
        });
    });

    it("uses an explicit recipient list, de-duplicated and minus exclusions", async () => {
        db.notification.createManyAndReturn.mockResolvedValue([]);

        await notify({
            ...BASE,
            recipientIds: ["u1", "u1", "", "u2", "actor"],
            excludeUserIds: ["actor"],
        });

        expect(db.workspaceMember.findMany).not.toHaveBeenCalled();
        const data =
            db.notification.createManyAndReturn.mock.calls[0]?.[0].data;
        expect(
            data.map((row: { recipientId: string }) => row.recipientId),
        ).toEqual(["u1", "u2"]);
    });

    it("writes nothing when there is nobody to tell", async () => {
        await notify({
            ...BASE,
            recipientIds: ["actor"],
            excludeUserIds: ["actor"],
        });
        expect(db.notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it("publishes each created row to its recipient on the bus", async () => {
        const received: string[] = [];
        const off = notificationBus.subscribe("notify-u1", (payload) =>
            received.push(payload.id),
        );
        db.user.findUnique.mockResolvedValue(null);
        db.notification.createManyAndReturn.mockResolvedValue([
            createdRow("notify-u1"),
            createdRow("someone-else"),
        ]);

        await notify({ ...BASE, recipientIds: ["notify-u1", "someone-else"] });

        expect(received).toEqual(["n-notify-u1"]);
        off();
    });

    it("queues a push for the rows it created", async () => {
        const rows = [createdRow("u1"), createdRow("u2")];
        db.notification.createManyAndReturn.mockResolvedValue(rows);

        await notify({ ...BASE, recipientIds: ["u1", "u2"] });

        expect(queuePush).toHaveBeenCalledWith(rows);
    });

    it.each(["task", "document"] as const)(
        "remembers which %s it is about, and locks it until it is written",
        async (kind) => {
            db.$queryRaw.mockResolvedValue([{}]);
            const rows = [createdRow("u1")];
            db.notification.createManyAndReturn.mockResolvedValue(rows);

            await notify({
                ...BASE,
                recipientIds: ["u1"],
                target: { kind, id: "x1" },
            });

            const [{ data }] =
                db.notification.createManyAndReturn.mock.calls[0];
            expect(data[0].targetId).toBe("x1");
            const [sql, id] = db.$queryRaw.mock.calls[0];
            expect(sql.join("?").toLowerCase()).toContain(`from "${kind}"`);
            expect(sql.join("?")).toContain("FOR KEY SHARE");
            expect(id).toBe("x1");
            expect(queuePush).toHaveBeenCalledWith(rows);
        },
    );

    it("tells nobody about a task that was deleted meanwhile", async () => {
        db.$queryRaw.mockResolvedValue([]);
        db.notification.createManyAndReturn.mockResolvedValue([
            createdRow("gone-u1"),
        ]);
        const received = jest.fn();
        const off = notificationBus.subscribe("gone-u1", received);

        await notify({
            ...BASE,
            recipientIds: ["gone-u1"],
            target: { kind: "task", id: "t1" },
        });

        expect(db.notification.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ["n-gone-u1"] } },
        });
        expect(received).not.toHaveBeenCalled();
        expect(jest.mocked(queuePush).mock.calls.flat(2)).toEqual([]);
        off();
    });

    it("forgets what was said about one task in its workspace", async () => {
        await forgetNotifications("w1", "t1");
        expect(db.notification.deleteMany).toHaveBeenCalledWith({
            where: { workspaceId: "w1", targetId: "t1" },
        });
    });

    it("never fails the caller: errors are reported and swallowed", async () => {
        db.workspaceMember.findMany.mockRejectedValue(new Error("db down"));

        await expect(notify(BASE)).resolves.toBeUndefined();
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});
