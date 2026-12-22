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
    ])("refuses %s", (_, endpoint) => {
        expect(isPushServiceEndpoint(endpoint)).toBe(false);
    });
});

describe("pushSubscriptionSchema", () => {
    const valid = {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    };

    it("accepts what a browser produces and drops the rest", () => {
        expect(
            pushSubscriptionSchema.parse({ ...valid, expirationTime: null }),
        ).toEqual(valid);
    });

    it("refuses malformed keys and overlong endpoints", () => {
        for (const bad of [
            { ...valid, keys: { ...valid.keys, p256dh: "short" } },
            { ...valid, keys: { ...valid.keys, auth: "!".repeat(22) } },
            { ...valid, endpoint: valid.endpoint + "x".repeat(2048) },
        ]) {
            expect(pushSubscriptionSchema.safeParse(bad).success).toBe(false);
        }
    });
});
