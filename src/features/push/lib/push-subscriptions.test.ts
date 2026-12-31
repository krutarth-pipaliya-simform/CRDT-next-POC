import type { Session } from "next-auth";

import {
    MAX_SUBSCRIPTIONS_PER_USER,
    removePushSubscription,
    rotatePushSubscription,
    savePushSubscription,
    touchPushSubscription,
} from "@/features/push/lib/push-subscriptions";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/one";
const input = { endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } };
const { pushSubscription } = db;

beforeEach(() => {
    resetDb();
    db.$queryRaw.mockResolvedValue([{ sessionVersion: 2 }]);
    pushSubscription.createMany.mockResolvedValue({ count: 1 });
    pushSubscription.findMany.mockResolvedValue([]);
    pushSubscription.updateMany.mockResolvedValue({ count: 1 });
});

const session = (id: string): Session => ({
    user: { id },
    sessionVersion: 2,
    expires: "",
});

describe("savePushSubscription", () => {
    it("moves another account's row only when the keys are the same", async () => {
        expect(await savePushSubscription(session("second"), input)).toBe(
            "saved",
        );

        const { where, data } = pushSubscription.updateMany.mock.calls[0]?.[0];
        expect(where).toEqual({
            endpoint: ENDPOINT,
            OR: [{ userId: "second" }, { p256dh: "p", auth: "a" }],
        });
        // The one row for this browser changes owner: none is left that
        // could still deliver to the first account.
        expect(data).toMatchObject({ userId: "second" });
        expect(pushSubscription.createMany).not.toHaveBeenCalled();
    });

    it("creates the row of a new browser", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        expect(await savePushSubscription(session("u1"), input)).toBe("saved");
        expect(pushSubscription.createMany.mock.calls[0]?.[0]).toMatchObject({
            data: [
                { userId: "u1", endpoint: ENDPOINT, p256dh: "p", auth: "a" },
            ],
            // A duplicate error would end the transaction.
            skipDuplicates: true,
        });
    });

    it("refuses someone else's endpoint with other keys", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        pushSubscription.createMany.mockResolvedValue({ count: 0 });
        expect(await savePushSubscription(session("attacker"), input)).toBe(
            "not_yours",
        );
    });

    it("accepts a row the same browser created at the same moment", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 0 })
            .mockResolvedValueOnce({ count: 1 });
        pushSubscription.createMany.mockResolvedValue({ count: 0 });
        expect(await savePushSubscription(session("u1"), input)).toBe("saved");
    });

    it("passes any other database error on", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        pushSubscription.createMany.mockRejectedValue(new Error("down"));
        await expect(
            savePushSubscription(session("u1"), input),
        ).rejects.toThrow("down");
    });
});

it.each([
    ["was raised", [{ sessionVersion: 3 }]],
    ["is gone with its user", []],
])("writes nothing once the session's version %s", async (_when, rows) => {
    db.$queryRaw.mockResolvedValue(rows);
    expect(await savePushSubscription(session("u1"), input)).toBe(
        "session_ended",
    );
    expect(pushSubscription.updateMany).not.toHaveBeenCalled();
    expect(pushSubscription.createMany).not.toHaveBeenCalled();
});

it("drops the longest unused browsers above the cap", async () => {
    pushSubscription.findMany.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);

    await savePushSubscription(session("u1"), input);

    expect(pushSubscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
            where: { userId: "u1" },
            orderBy: { lastSeenAt: "desc" },
            skip: MAX_SUBSCRIPTIONS_PER_USER,
        }),
    );
    expect(pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ["s1", "s2"] } },
    });
});

it("deletes nothing below the cap", async () => {
    await savePushSubscription(session("u1"), input);
    expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
});

it("scopes removal and the ownership check to the caller", async () => {
    await removePushSubscription("u1", ENDPOINT);
    expect(pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { userId: "u1", endpoint: ENDPOINT },
    });

    pushSubscription.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await touchPushSubscription("u1", ENDPOINT)).toBe(true);
    pushSubscription.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await touchPushSubscription("u2", ENDPOINT)).toBe(false);
});

describe("rotatePushSubscription", () => {
    const old = "https://fcm.googleapis.com/fcm/send/old";

    it("replaces the old endpoint of its owner", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 1 });
        expect(await rotatePushSubscription(session("u1"), old, input)).toBe(
            "saved",
        );
        expect(pushSubscription.updateMany.mock.calls[1]?.[0].where).toEqual(
            expect.objectContaining({ endpoint: ENDPOINT }),
        );
        expect(pushSubscription.deleteMany).toHaveBeenCalledWith({
            where: { userId: "u1", endpoint: old },
        });
    });

    it("keeps the row when only the keys changed", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 1 });
        expect(
            await rotatePushSubscription(session("u1"), ENDPOINT, input),
        ).toBe("saved");
        expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("refuses an endpoint the account did not own", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        expect(await rotatePushSubscription(session("u2"), old, input)).toBe(
            "not_yours",
        );
        expect(pushSubscription.createMany).not.toHaveBeenCalled();
    });

    it("keeps the old row when the new endpoint is someone else's", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValue({ count: 0 });
        pushSubscription.createMany.mockResolvedValue({ count: 0 });
        expect(await rotatePushSubscription(session("u1"), old, input)).toBe(
            "not_yours",
        );
        expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("keeps the old row when the session has ended", async () => {
        db.$queryRaw.mockResolvedValue([{ sessionVersion: 3 }]);
        expect(await rotatePushSubscription(session("u1"), old, input)).toBe(
            "session_ended",
        );
        expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("says yes again when the browser repeats a finished replacement", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 0 }) // the old row is gone
            .mockResolvedValueOnce({ count: 1 }); // the new one is ours
        expect(await rotatePushSubscription(session("u1"), old, input)).toBe(
            "saved",
        );
    });
});
