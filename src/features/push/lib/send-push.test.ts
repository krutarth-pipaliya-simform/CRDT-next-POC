import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";

import { captureException, suppressTracing } from "@sentry/nextjs";
import { after } from "next/server";
import { sendNotification } from "web-push";

import {
    deliverPush,
    queuePush,
    toPushPayload,
} from "@/features/push/lib/send-push";
import { getVapidDetails } from "@/features/push/lib/vapid";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("@sentry/nextjs", () => ({
    captureException: jest.fn(),
    suppressTracing: jest.fn((run: () => unknown) => run()),
}));
// No network here; the last test checks the arguments with the real library.
jest.mock("web-push", () => ({ sendNotification: jest.fn() }));
jest.mock("@/features/push/lib/vapid", () => ({ getVapidDetails: jest.fn() }));

const send = jest.mocked(sendNotification);
const vapid = { subject: "mailto:a@b.c", publicKey: "pub", privateKey: "key" };

function subscription(id: string, userId: string) {
    return {
        id,
        userId,
        endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
        p256dh: "p",
        auth: "a",
    };
}
const note = {
    id: "n1",
    recipientId: "u1",
    title: "Ana mentioned you",
    body: "in Roadmap",
    href: "/w1/chat",
    workspaceId: "w1",
};

function failWith(statusCode: number) {
    return Object.assign(new Error("push service said no"), { statusCode });
}

beforeEach(() => {
    resetDb();
    send.mockReset();
    jest.mocked(after).mockReset();
    jest.mocked(getVapidDetails).mockReturnValue(vapid);
    db.workspaceMember.findMany.mockResolvedValue([
        { workspaceId: "w1", userId: "u1" },
        { workspaceId: "w1", userId: "u2" },
    ]);
    jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
});

describe("toPushPayload", () => {
    it("carries the id, text and relative link", () => {
        expect(JSON.parse(toPushPayload(note))).toEqual({
            id: "n1",
            title: note.title,
            body: note.body,
            href: note.href,
        });
    });

    it("stays far below the 4 KB limit, without splitting an emoji", () => {
        const payload = toPushPayload({
            ...note,
            title: "\u{1F680}".repeat(500),
            body: "\u{1F680}".repeat(5000),
        });
        expect(Buffer.byteLength(payload)).toBeLessThan(3000);
        expect(JSON.parse(payload).title).toBe(`${"\u{1F680}".repeat(119)}…`);
    });

    it.each(["https://evil.io", "//evil.io", "/\\evil.io", "javascript:x"])(
        "drops the link %s",
        (href) => {
            expect(
                JSON.parse(toPushPayload({ ...note, href })).href,
            ).toBeNull();
        },
    );
});

describe("deliverPush", () => {
    it("sends each notification to its own recipient's browsers only", async () => {
        db.pushSubscription.findMany.mockResolvedValue([
            subscription("phone", "u1"),
            subscription("laptop", "u1"),
            subscription("other", "u2"),
        ]);

        await deliverPush([note, { ...note, id: "n2", recipientId: "u2" }]);

        const sent = send.mock.calls.map(([target, payload]) => [
            target.endpoint.split("/").pop(),
            JSON.parse(String(payload)).id,
        ]);
        expect(sent).toEqual([
            ["phone", "n1"],
            ["laptop", "n1"],
            ["other", "n2"],
        ]);
        expect(send.mock.calls[0]?.[2]).toMatchObject({
            vapidDetails: vapid,
            timeout: expect.any(Number),
        });
    });

    it("sends nothing about a workspace the recipient has left", async () => {
        db.workspaceMember.findMany.mockResolvedValue([
            { workspaceId: "w1", userId: "u2" },
            { workspaceId: "w2", userId: "u1" },
        ]);
        db.pushSubscription.findMany.mockResolvedValue([
            subscription("phone", "u1"),
        ]);

        await deliverPush([note, { ...note, id: "n2", workspaceId: "w2" }]);

        const sent = send.mock.calls.map(
            ([, payload]) => JSON.parse(String(payload)).id,
        );
        expect(sent).toEqual(["n2"]);
        expect(db.workspaceMember.findMany.mock.calls[0]?.[0].where).toEqual({
            workspaceId: { in: ["w1", "w2"] },
            userId: { in: ["u1", "u1"] },
        });
    });

    it("does not look up members when nobody has a subscription", async () => {
        db.pushSubscription.findMany.mockResolvedValue([]);
        await deliverPush([note]);
        expect(db.workspaceMember.findMany).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it("leaves out people on Do not disturb and browsers whose session lapsed", async () => {
        db.pushSubscription.findMany.mockResolvedValue([]);
        await deliverPush([note]);

        const { where } = db.pushSubscription.findMany.mock.calls[0]?.[0];
        expect(where.user).toEqual({ status: { not: "DO_NOT_DISTURB" } });
        const days = (Date.now() - where.lastSeenAt.gt.getTime()) / 86_400_000;
        expect(days).toBeCloseTo(30, 2);
    });

    it("removes only subscriptions the push service reports as gone", async () => {
        const ids = ["ok", "gone", "missing", "busy", "stalled"];
        db.pushSubscription.findMany.mockResolvedValue(
            ids.map((id) => subscription(id, "u1")),
        );
        send.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} })
            .mockRejectedValueOnce(failWith(410))
            .mockRejectedValueOnce(failWith(404))
            .mockRejectedValueOnce(failWith(503))
            .mockRejectedValueOnce(new Error("Socket timeout"));

        await deliverPush([note]);

        expect(db.pushSubscription.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ["gone", "missing"] } },
        });
        // Endpoints are capability URLs and must not reach the logs.
        expect(
            JSON.stringify(jest.mocked(console.error).mock.calls),
        ).not.toContain("googleapis");
        // The 503 and the timeout; a browser that is gone is expected.
        expect(captureException).toHaveBeenCalledTimes(2);
        expect(
            String(jest.mocked(captureException).mock.calls[0]?.[0]),
        ).toContain("503");
    });

    it("gives up on a send that never settles, and finishes the batch", async () => {
        db.pushSubscription.findMany.mockResolvedValue([
            subscription("hung", "u1"),
            subscription("gone", "u1"),
        ]);
        send.mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(
            failWith(410),
        );
        jest.useFakeTimers();
        try {
            const done = deliverPush([note]);
            await jest.advanceTimersByTimeAsync(10_000);
            await expect(done).resolves.toBeUndefined();
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
        expect(db.pushSubscription.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ["gone"] } },
        });
    });

    it("sends with monitoring suppressed, so no span records the endpoint", async () => {
        db.pushSubscription.findMany.mockResolvedValue([
            subscription("phone", "u1"),
        ]);
        let inside = false;
        jest.mocked(suppressTracing).mockImplementationOnce((run) => {
            inside = true;
            const result = run();
            inside = false;
            return result;
        });
        send.mockImplementationOnce(async () => {
            expect(inside).toBe(true);
            return { statusCode: 201, body: "", headers: {} };
        });
        await deliverPush([note]);
        expect(send).toHaveBeenCalledTimes(1);
        expect(console.error).not.toHaveBeenCalled();
    });

    it("hands web-push arguments it can encrypt and sign", async () => {
        const { generateRequestDetails } =
            jest.requireActual<typeof import("web-push")>("web-push");
        const point = () => {
            const curve = createECDH("prime256v1");
            curve.generateKeys();
            return curve;
        };
        const server = point();
        const publicKey = server.getPublicKey();
        jest.mocked(getVapidDetails).mockReturnValue({
            subject: "mailto:a@example.com",
            publicKey: publicKey.toString("base64url"),
            privateKey: Buffer.concat([
                Buffer.alloc(32 - server.getPrivateKey().length),
                server.getPrivateKey(),
            ]).toString("base64url"),
        });
        db.pushSubscription.findMany.mockResolvedValue([
            {
                ...subscription("phone", "u1"),
                p256dh: point().getPublicKey().toString("base64url"),
                auth: randomBytes(16).toString("base64url"),
            },
        ]);

        await deliverPush([note]);
        const [target, payload, options] = send.mock.calls[0] ?? [];
        if (!target) throw new Error("nothing was sent");
        const request = generateRequestDetails(
            target,
            String(payload),
            options,
        );

        expect(request.endpoint).toBe(
            "https://fcm.googleapis.com/fcm/send/phone",
        );
        expect(request.headers).toMatchObject({
            TTL: 3600,
            "Content-Encoding": "aes128gcm",
        });
        expect(request.body?.length).toBeGreaterThan(String(payload).length);
        expect(request.body?.toString()).not.toContain(note.title);

        const [, token, key] =
            /^vapid t=(.+), k=(.+)$/.exec(request.headers.Authorization) ?? [];
        expect(key).toBe(publicKey.toString("base64url"));
        const [head, claims, signature] = String(token).split(".");
        expect(
            JSON.parse(Buffer.from(claims, "base64url").toString()),
        ).toMatchObject({
            aud: "https://fcm.googleapis.com",
            sub: "mailto:a@example.com",
        });
        expect(
            verify(
                "sha256",
                Buffer.from(`${head}.${claims}`),
                {
                    key: createPublicKey({
                        format: "jwk",
                        key: {
                            kty: "EC",
                            crv: "P-256",
                            x: publicKey.subarray(1, 33).toString("base64url"),
                            y: publicKey.subarray(33).toString("base64url"),
                        },
                    }),
                    dsaEncoding: "ieee-p1363",
                },
                Buffer.from(signature, "base64url"),
            ),
        ).toBe(true);
    });

    it("swallows a database failure", async () => {
        db.pushSubscription.findMany.mockRejectedValue(new Error("db down"));
        await expect(deliverPush([note])).resolves.toBeUndefined();
        expect(console.error).toHaveBeenCalled();
    });

    it("does nothing when push is not configured", async () => {
        jest.mocked(getVapidDetails).mockReturnValue(null);
        await deliverPush([note]);
        expect(db.pushSubscription.findMany).not.toHaveBeenCalled();
    });
});

describe("queuePush", () => {
    it("waits for the response before touching anything", () => {
        queuePush([note]);
        expect(after).toHaveBeenCalledTimes(1);
        expect(db.pushSubscription.findMany).not.toHaveBeenCalled();
    });

    it("still delivers outside a request, where after() throws", async () => {
        jest.mocked(after).mockImplementation(() => {
            throw new Error("outside a request scope");
        });
        db.pushSubscription.findMany.mockResolvedValue([]);
        expect(() => queuePush([note])).not.toThrow();
        expect(db.pushSubscription.findMany).toHaveBeenCalled();
    });

    it("schedules nothing without configuration or notifications", () => {
        queuePush([]);
        jest.mocked(getVapidDetails).mockReturnValue(null);
        queuePush([note]);
        expect(after).not.toHaveBeenCalled();
    });
});
