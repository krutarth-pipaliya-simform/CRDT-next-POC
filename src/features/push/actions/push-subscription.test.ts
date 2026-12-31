import { createECDH } from "node:crypto";

import { DELETE, POST } from "@/app/api/push/subscription/route";
import {
    checkPushSubscriptionAction,
    subscribeToPushAction,
    unsubscribeFromPushAction,
} from "@/features/push/actions/push-subscription";
import { getVapidDetails } from "@/features/push/lib/vapid";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/push/lib/vapid", () => ({ getVapidDetails: jest.fn() }));

const { pushSubscription } = db;
const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
const subscription = {
    endpoint,
    keys: {
        p256dh: createECDH("prime256v1").generateKeys("base64url"),
        auth: "a".repeat(22),
    },
};
const internal = { ...subscription, endpoint: "https://10.0.0.1/admin" };

function request(method: string, body: unknown, origin = "http://app.test") {
    return new Request("http://app.test/api/push/subscription", {
        method,
        headers: { origin, host: "app.test" },
        body: JSON.stringify(body),
    });
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    db.$queryRaw.mockResolvedValue([{ sessionVersion: 0 }]);
    pushSubscription.findMany.mockResolvedValue([]);
    pushSubscription.createMany.mockResolvedValue({ count: 1 });
    pushSubscription.updateMany.mockResolvedValue({ count: 1 });
    jest.mocked(getVapidDetails).mockReturnValue({
        subject: "mailto:a@b.c",
        publicKey: "p",
        privateKey: "k",
    });
});

function expectNoWrites() {
    expect(pushSubscription.createMany).not.toHaveBeenCalled();
    expect(pushSubscription.updateMany).not.toHaveBeenCalled();
    expect(pushSubscription.deleteMany).not.toHaveBeenCalled();
}

it("registers the browser for the session's user, not one named in the input", async () => {
    pushSubscription.updateMany.mockResolvedValue({ count: 0 });
    const result = await subscribeToPushAction({
        ...subscription,
        userId: "victim",
    });
    expect(result).toEqual({ success: true });
    expect(pushSubscription.createMany.mock.calls[0]?.[0].data[0].userId).toBe(
        "u1",
    );
});

it("writes nothing when signed out", async () => {
    signOutSession();
    expect((await subscribeToPushAction(subscription)).success).toBe(false);
    expect((await unsubscribeFromPushAction({ endpoint })).success).toBe(false);
    expect(await checkPushSubscriptionAction({ endpoint })).toEqual({
        success: true,
        data: { owned: false },
    });
    const rotation = { oldEndpoint: endpoint, subscription };
    expect((await POST(request("POST", rotation))).status).toBe(401);
    expect((await DELETE(request("DELETE", { endpoint }))).status).toBe(401);
    expectNoWrites();
});

it("refuses endpoints outside the push services everywhere", async () => {
    expect((await subscribeToPushAction(internal)).success).toBe(false);
    const rotation = { oldEndpoint: endpoint, subscription: internal };
    expect((await POST(request("POST", rotation))).status).toBe(400);
    expect((await POST(request("POST", null))).status).toBe(400);
    expect((await DELETE(request("DELETE", {}))).status).toBe(400);
    expectNoWrites();
});

it("refuses an endpoint registered with other keys", async () => {
    pushSubscription.updateMany.mockResolvedValue({ count: 0 });
    pushSubscription.createMany.mockResolvedValue({ count: 0 });
    expect((await subscribeToPushAction(subscription)).success).toBe(false);
});

it("refuses a session that ended since its last check", async () => {
    db.$queryRaw.mockResolvedValue([{ sessionVersion: 1 }]);
    expect(await subscribeToPushAction(subscription)).toEqual({
        success: false,
        error: "Your session has ended. Log in again.",
    });
    expectNoWrites();
    const rotation = { oldEndpoint: endpoint, subscription };
    expect((await POST(request("POST", rotation))).status).toBe(401);
    expect(pushSubscription.createMany).not.toHaveBeenCalled();
});

it("refuses to subscribe when push is not configured", async () => {
    jest.mocked(getVapidDetails).mockReturnValue(null);
    expect((await subscribeToPushAction(subscription)).success).toBe(false);
    expectNoWrites();
});

it("reports database problems instead of throwing", async () => {
    pushSubscription.deleteMany.mockRejectedValue(new Error("down"));
    pushSubscription.updateMany.mockRejectedValue(new Error("down"));
    expect((await subscribeToPushAction(subscription)).success).toBe(false);
    expect((await unsubscribeFromPushAction({ endpoint })).success).toBe(false);
    expect(await checkPushSubscriptionAction({ endpoint })).toEqual({
        success: false,
    });
});

it("route: follows a replaced subscription and removes one at sign-out", async () => {
    const rotation = { oldEndpoint: endpoint, subscription };
    expect((await POST(request("POST", rotation))).status).toBe(204);
    pushSubscription.updateMany.mockResolvedValue({ count: 0 });
    expect((await POST(request("POST", rotation))).status).toBe(404);

    expect((await DELETE(request("DELETE", { endpoint }))).status).toBe(204);
    expect(pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { userId: "u1", endpoint },
    });
});

it("route: refuses another site", async () => {
    const foreign = "https://evil.io";
    expect(
        (await DELETE(request("DELETE", { endpoint }, foreign))).status,
    ).toBe(403);
    expect((await POST(request("POST", {}, foreign))).status).toBe(403);
    expectNoWrites();
});

it("route: answers a signed-out caller with 401 JSON", async () => {
    signOutSession();
    for (const response of [
        await POST(request("POST", { oldEndpoint: endpoint, subscription })),
        await DELETE(request("DELETE", { endpoint })),
    ]) {
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ code: "SIGNED_OUT" });
    }
    expectNoWrites();
});

it("route: refuses text the database cannot store", async () => {
    const broken = `${endpoint}\0`;
    const rotation = { oldEndpoint: broken, subscription };
    expect((await POST(request("POST", rotation))).status).toBe(400);
    expect((await DELETE(request("DELETE", { endpoint: broken }))).status).toBe(
        400,
    );
    expectNoWrites();
});
