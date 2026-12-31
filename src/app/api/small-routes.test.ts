import { generateKeyPairSync } from "node:crypto";

import { revalidateTag } from "next/cache";

import {
    removePushSubscription,
    rotatePushSubscription,
} from "@/features/push/lib/push-subscriptions";
import { env } from "@/lib/env";
import { signInAs, signOutSession } from "@/test/mock-auth";

import { POST as revalidateCms } from "./cms/revalidate/route";
import { GET as ping } from "./ping/route";
import {
    DELETE as removeSubscription,
    POST as rotateSubscription,
} from "./push/subscription/route";
import { GET as sentryTest } from "./sentry-test/route";

jest.mock("next/cache", () => ({ revalidateTag: jest.fn() }));
jest.mock("@/lib/env", () => ({ env: {} }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/push/lib/push-subscriptions", () => ({
    removePushSubscription: jest.fn(),
    rotatePushSubscription: jest.fn(),
}));

beforeEach(() => signInAs("u1"));

describe("the CMS webhook", () => {
    const send = async (headers: Record<string, string>) =>
        (
            await revalidateCms(
                new Request("http://app.test", { method: "POST", headers }),
            )
        ).status;

    beforeEach(() => {
        env.CMS_REVALIDATE_SECRET = "s3cret";
    });

    it.each<Record<string, string>>([
        { authorization: "Bearer s3cret" },
        { "x-cms-secret": "s3cret" },
    ])("refreshes the content for %j", async (headers) => {
        expect(await send(headers)).toBe(200);
        expect(revalidateTag).toHaveBeenCalledWith(expect.any(String), {
            expire: 0,
        });
    });

    it.each<Record<string, string>>([
        {},
        { authorization: "Bearer wrong" },
        { "x-cms-secret": "s3" },
    ])("refuses %j", async (headers) => {
        expect(await send(headers)).toBe(401);
        expect(revalidateTag).not.toHaveBeenCalled();
    });

    it("is closed, not open, without a secret", async () => {
        env.CMS_REVALIDATE_SECRET = undefined;
        expect(await send({})).toBe(503);
        expect(revalidateTag).not.toHaveBeenCalled();
    });
});

describe("the push subscription route", () => {
    const { publicKey } = generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
    });
    const { x, y } = publicKey.export({ format: "jwk" });
    const point = Buffer.concat([
        Buffer.from([4]),
        Buffer.from(String(x), "base64url"),
        Buffer.from(String(y), "base64url"),
    ]);
    const endpoint = "https://fcm.googleapis.com/fcm/send/new";
    const oldEndpoint = "https://fcm.googleapis.com/fcm/send/old";
    const subscription = {
        endpoint,
        keys: { p256dh: point.toString("base64url"), auth: "a".repeat(22) },
    };
    const ROTATE = { oldEndpoint, subscription };

    async function call(
        handler: (request: Request) => Promise<Response>,
        body: unknown,
        origin = "http://app.test",
    ) {
        const request = new Request("http://app.test/api/push/subscription", {
            method: "POST",
            body: typeof body === "string" ? body : JSON.stringify(body),
        });
        // `Request` drops forbidden header names such as Origin.
        Object.defineProperty(request, "headers", {
            value: new Headers({ origin, host: "app.test" }),
        });
        return (await handler(request)).status;
    }

    it("replaces and removes only the caller's own", async () => {
        jest.mocked(rotatePushSubscription).mockResolvedValue("saved");
        expect(await call(rotateSubscription, ROTATE)).toBe(204);
        expect(rotatePushSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ user: { id: "u1" } }),
            oldEndpoint,
            subscription,
        );
        expect(await call(removeSubscription, { endpoint })).toBe(204);
        expect(removePushSubscription).toHaveBeenCalledWith("u1", endpoint);
    });

    it("answers 404 for a subscription that is not the caller's", async () => {
        jest.mocked(rotatePushSubscription).mockResolvedValue("not_yours");
        expect(await call(rotateSubscription, ROTATE)).toBe(404);
    });

    describe.each([
        ["replace", rotateSubscription, ROTATE],
        ["remove", removeSubscription, { endpoint }],
    ])("%s changes nothing", (_name, handler, body) => {
        afterEach(() => {
            expect(rotatePushSubscription).not.toHaveBeenCalled();
            expect(removePushSubscription).not.toHaveBeenCalled();
        });

        it("for another site", async () => {
            expect(await call(handler, body, "http://evil.test")).toBe(403);
        });

        it("when signed out", async () => {
            signOutSession();
            expect(await call(handler, body)).toBe(401);
        });

        it("for no JSON, or an address that is not a push service", async () => {
            expect(await call(handler, "nope")).toBe(400);
            const inside = "http://169.254.169.254/";
            expect(
                await call(handler, {
                    endpoint: inside,
                    oldEndpoint: inside,
                    subscription: { ...subscription, endpoint: inside },
                }),
            ).toBe(400);
        });
    });
});

it("ping says whether the caller is signed in, and nothing else", async () => {
    expect((await ping()).status).toBe(204);
    signOutSession();
    const refused = await ping();
    expect([refused.status, await refused.text()]).toEqual([401, ""]);
});

describe("the Sentry check", () => {
    afterEach(() => jest.restoreAllMocks());

    it("fails on purpose, but does not exist in production", async () => {
        await expect(sentryTest()).rejects.toThrow("Sentry verification");
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
        });
        expect((await sentryTest()).status).toBe(404);
    });
});
