import { createECDH } from "node:crypto";

import {
    isPushServiceEndpoint,
    pushSubscriptionSchema,
} from "@/features/push/schemas";

describe("isPushServiceEndpoint", () => {
    it.each([
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://web.push.apple.com/abc",
        "https://wns2-by3p.notify.windows.com/w/?token=abc",
    ])("accepts %s", (endpoint) => {
        expect(isPushServiceEndpoint(endpoint)).toBe(true);
    });

    it.each([
        ["plain http", "http://fcm.googleapis.com/x"],
        ["localhost", "https://localhost/x"],
        ["a metadata address", "https://169.254.169.254/latest"],
        ["an unknown host", "https://example.com/x"],
        ["a look-alike suffix", "https://evilpush.apple.com/x"],
        ["an allowed name as a prefix", "https://fcm.googleapis.com.evil.io/x"],
        ["a subdomain of an exact host", "https://a.fcm.googleapis.com/x"],
        [
            "an allowed name as user info",
            "https://fcm.googleapis.com@evil.io/x",
        ],
        ["credentials", "https://u:p@fcm.googleapis.com/x"],
        ["another port", "https://fcm.googleapis.com:8443/x"],
        ["a backslash trick", "https://evil.io\\.push.apple.com/x"],
        ["not a URL", "nope"],
        ["a NUL byte", "https://fcm.googleapis.com/x\0"],
        ["surrounding space", " https://fcm.googleapis.com/x"],
    ])("refuses %s", (_, endpoint) => {
        expect(isPushServiceEndpoint(endpoint)).toBe(false);
    });
});

describe("pushSubscriptionSchema", () => {
    const point = createECDH("prime256v1").generateKeys();
    const offCurve = Buffer.from(point);
    offCurve[64] ^= 1;
    const hybrid = Buffer.from(point);
    hybrid[0] = 6 + (point[64] % 2);
    const valid = {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: point.toString("base64url"), auth: "a".repeat(22) },
    };

    it("accepts what a browser produces and drops the rest", () => {
        expect(
            pushSubscriptionSchema.parse({ ...valid, expirationTime: null }),
        ).toEqual(valid);
    });

    it("refuses malformed keys and overlong endpoints", () => {
        for (const bad of [
            { ...valid, keys: { ...valid.keys, p256dh: "short" } },
            ...[offCurve, hybrid].map((key) => ({
                ...valid,
                keys: { ...valid.keys, p256dh: key.toString("base64url") },
            })),
            { ...valid, keys: { ...valid.keys, auth: "!".repeat(22) } },
            { ...valid, endpoint: valid.endpoint + "x".repeat(2048) },
        ]) {
            expect(pushSubscriptionSchema.safeParse(bad).success).toBe(false);
        }
    });
});
