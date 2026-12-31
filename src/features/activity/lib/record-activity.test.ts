import { activityBus } from "@/lib/activity-bus";
import { reportError } from "@/lib/report-error";
import { db, resetDb } from "@/test/mock-db";

import { forgetActivity, recordActivity } from "./record-activity";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

beforeEach(() => {
    resetDb();
});

/** The parameters and SQL of the one query that locks the target. */
function lockQuery() {
    const [sql, ...values] = db.$queryRaw.mock.calls[0];
    return { sql: sql.join("?"), values };
}

describe("recordActivity", () => {
    it("stores the event and publishes it to the workspace's stream", async () => {
        const received: unknown[] = [];
        const unsubscribe = activityBus.subscribe("w1", (payload) =>
            received.push(payload),
        );
        db.$queryRaw.mockResolvedValue([{}]);
        db.activityEvent.create.mockResolvedValue({
            id: "e1",
            kind: "DOCUMENT_CREATED",
            workspaceId: "w1",
            subject: "Plan",
            detail: null,
            href: "/w1/documents/d1",
            createdAt: new Date("2026-01-01T00:00:00Z"),
            actor: { id: "u1", name: "Ada", image: null },
        });

        await recordActivity({
            workspaceId: "w1",
            kind: "DOCUMENT_CREATED",
            actorId: "u1",
            subject: "Plan",
            href: "/w1/documents/d1",
            targetId: "d1",
        });
        unsubscribe();

        expect(db.activityEvent.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: {
                    workspaceId: "w1",
                    kind: "DOCUMENT_CREATED",
                    actorId: "u1",
                    subject: "Plan",
                    detail: null,
                    href: "/w1/documents/d1",
                    targetId: "d1",
                },
            }),
        );
        expect(received).toEqual([
            expect.objectContaining({
                id: "e1",
                createdAt: "2026-01-01T00:00:00.000Z",
            }),
        ]);
    });

    it.each([
        ["TASK_CREATED" as const, '"Task"'],
        ["DOCUMENT_CREATED" as const, '"Document"'],
    ])("keeps no %s whose target is gone", async (kind, table) => {
        const listener = jest.fn();
        const unsubscribe = activityBus.subscribe("w1", listener);
        db.activityEvent.create.mockResolvedValue({ id: "e1" });
        db.$queryRaw.mockResolvedValue([]);
        await recordActivity({ workspaceId: "w1", kind, targetId: "t1" });
        unsubscribe();

        expect(lockQuery().sql).toContain(`FROM ${table}`);
        expect(lockQuery().sql).toContain("FOR KEY SHARE");
        expect(lockQuery().values).toEqual(["t1"]);
        expect(db.activityEvent.delete).toHaveBeenCalledWith({
            where: { id: "e1" },
        });
        expect(listener).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it("reports and swallows a failure", async () => {
        db.activityEvent.create.mockRejectedValue(new Error("db down"));

        await expect(
            recordActivity({ workspaceId: "w1", kind: "MEMBER_JOINED" }),
        ).resolves.toBeUndefined();
        expect(reportError).toHaveBeenCalled();
    });
});

describe("forgetActivity", () => {
    it("deletes every event about one target in its workspace", () => {
        void forgetActivity("w1", "t1");
        expect(db.activityEvent.deleteMany).toHaveBeenCalledWith({
            where: { workspaceId: "w1", targetId: "t1" },
        });
    });
});
