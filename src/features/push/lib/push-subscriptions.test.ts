import { Prisma } from "@prisma/client";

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
    pushSubscription.findMany.mockResolvedValue([]);
    pushSubscription.updateMany.mockResolvedValue({ count: 1 });
});

const duplicate = () =>
    new Prisma.PrismaClientKnownRequestError("duplicate", {
        code: "P2002",
        clientVersion: "test",
    });

describe("savePushSubscription", () => {
    it("moves another account's row only when the keys are the same", async () => {
        expect(await savePushSubscription("second", input)).toBe(true);

        const { where, data } = pushSubscription.updateMany.mock.calls[0]?.[0];
        expect(where).toEqual({
            endpoint: ENDPOINT,
            OR: [{ userId: "second" }, { p256dh: "p", auth: "a" }],
        });
        // The one row for this browser changes owner: none is left that
        // could still deliver to the first account.
        expect(data).toMatchObject({ userId: "second" });
        expect(pushSubscription.create).not.toHaveBeenCalled();
    });

    it("creates the row of a new browser", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        expect(await savePushSubscription("u1", input)).toBe(true);
        expect(pushSubscription.create.mock.calls[0]?.[0].data).toMatchObject({
            userId: "u1",
            endpoint: ENDPOINT,
            p256dh: "p",
            auth: "a",
        });
    });

    it("refuses someone else's endpoint with other keys", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        pushSubscription.create.mockRejectedValue(duplicate());
        expect(await savePushSubscription("attacker", input)).toBe(false);
    });

    it("accepts a row the same browser created at the same moment", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 0 })
            .mockResolvedValueOnce({ count: 1 });
        pushSubscription.create.mockRejectedValue(duplicate());
        expect(await savePushSubscription("u1", input)).toBe(true);
    });

    it("passes any other database error on", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        pushSubscription.create.mockRejectedValue(new Error("down"));
        await expect(savePushSubscription("u1", input)).rejects.toThrow("down");
    });
});

it("drops the longest unused browsers above the cap", async () => {
    pushSubscription.findMany.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);

    await savePushSubscription("u1", input);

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
    await savePushSubscription("u1", input);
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
        expect(await rotatePushSubscription("u1", old, input)).toBe(true);
        expect(pushSubscription.updateMany.mock.calls[1]?.[0].where).toEqual(
            expect.objectContaining({ endpoint: ENDPOINT }),
        );
        expect(pushSubscription.deleteMany).toHaveBeenCalledWith({
            where: { userId: "u1", endpoint: old },
        });
    });

    it("keeps the row when only the keys changed", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 1 });
        expect(await rotatePushSubscription("u1", ENDPOINT, input)).toBe(true);
        expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("refuses an endpoint the account did not own", async () => {
        pushSubscription.updateMany.mockResolvedValue({ count: 0 });
        expect(await rotatePushSubscription("u2", old, input)).toBe(false);
        expect(pushSubscription.create).not.toHaveBeenCalled();
    });

    it("keeps the old row when the new endpoint is someone else's", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValue({ count: 0 });
        pushSubscription.create.mockRejectedValue(duplicate());
        expect(await rotatePushSubscription("u1", old, input)).toBe(false);
        expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("says yes again when the browser repeats a finished replacement", async () => {
        pushSubscription.updateMany
            .mockResolvedValueOnce({ count: 0 }) // the old row is gone
            .mockResolvedValueOnce({ count: 1 }); // the new one is ours
        expect(await rotatePushSubscription("u1", old, input)).toBe(true);
    });
});
