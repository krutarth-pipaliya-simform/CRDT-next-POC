import { ECDH } from "node:crypto";
import { z } from "zod";

/**
 * The push services browsers hand out endpoints for. Our server POSTs to the
 * stored endpoint, so anything else would let a caller aim it at internal
 * hosts (SSRF). An entry starting with a dot also accepts subdomains only.
 */
export const PUSH_SERVICE_HOSTS = [
    "fcm.googleapis.com", // Chrome, Edge on Android, Opera, Samsung Internet
    ".push.services.mozilla.com", // Firefox
    ".push.apple.com", // Safari
    ".notify.windows.com", // Edge on Windows
] as const;

export function isPushServiceEndpoint(endpoint: string): boolean {
    // Browsers hand out serialized URLs. `new URL()` would quietly repair
    // spaces and control characters that the stored text still has.
    if (!/^[\x21-\x7e]+$/.test(endpoint)) return false;

    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        return false;
    }

    return (
        url.protocol === "https:" &&
        // The URL parser drops :443, so any port left is a non-standard one.
        url.port === "" &&
        url.username === "" &&
        url.password === "" &&
        PUSH_SERVICE_HOSTS.some((host) =>
            host.startsWith(".")
                ? url.hostname.endsWith(host)
                : url.hostname === host,
        )
    );
}

/** Whether a key is a real P-256 point; nothing can be encrypted for others. */
function isPublicKey(p256dh: string): boolean {
    try {
        ECDH.convertKey(p256dh, "prime256v1", "base64url");
        // 4 marks an uncompressed point.
        return Buffer.from(p256dh, "base64url")[0] === 4;
    } catch {
        return false;
    }
}

export const pushEndpointSchema = z
    .string()
    .max(2048, "Push endpoint is too long")
    .refine(isPushServiceEndpoint, "Unknown push service");

/** `PushSubscription.toJSON()`, reduced to what a sender needs. */
export const pushSubscriptionSchema = z.object({
    endpoint: pushEndpointSchema,
    keys: z.object({
        // An uncompressed P-256 point: 65 bytes in base64url.
        p256dh: z
            .string()
            .regex(/^[\w-]{87}=?$/, "Invalid push key")
            .refine(isPublicKey, "Invalid push key"),
        // 16 random bytes in base64url.
        auth: z.string().regex(/^[\w-]{22}(==)?$/, "Invalid push secret"),
    }),
});

export const pushEndpointInputSchema = z.object({
    endpoint: pushEndpointSchema,
});

/** What the service worker reports when the browser replaces a subscription. */
export const rotatePushSubscriptionSchema = z.object({
    oldEndpoint: pushEndpointSchema,
    subscription: pushSubscriptionSchema,
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
