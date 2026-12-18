import { createHmac, timingSafeEqual } from "node:crypto";

export interface CollabGrant {
    userId: string;
    readOnly: boolean;
}

/**
 * Checks a ticket the app signed for one room (`src/lib/collab-token.ts` in
 * the app). Format: `base64url(JSON {r, u, a, e})` + `.` +
 * `base64url(HMAC-SHA256(secret, first part))`, where `r` is the room, `u`
 * the user id, `a` "rw" or "ro" and `e` the expiry in epoch seconds.
 *
 * Returns null unless the signature matches, the ticket is for `room` and it
 * has not expired.
 */
export function verifyCollabTicket(
    token: string | null,
    room: string,
    secret: string,
    now: number = Date.now(),
): CollabGrant | null {
    if (!token) return null;

    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) return null;

    const expected = createHmac("sha256", secret).update(payload).digest();
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return null;
    }

    let body: unknown;
    try {
        body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
        return null;
    }
    if (typeof body !== "object" || body === null) return null;

    const { r, u, a, e } = body as Record<string, unknown>;
    if (
        r !== room ||
        typeof u !== "string" ||
        (a !== "rw" && a !== "ro") ||
        typeof e !== "number" ||
        e * 1000 <= now
    ) {
        return null;
    }

    return { userId: u, readOnly: a === "ro" };
}

/**
 * True for messages that change the document: y-protocols sync step 2 and
 * update messages (`[0 = sync, 1 = step 2 | 2 = update, ...]`). Sync step 1
 * (asking for state) and awareness (presence) are reads.
 */
export function isDocumentWrite(message: Uint8Array): boolean {
    return message[0] === 0 && (message[1] === 1 || message[1] === 2);
}

/**
 * True when `header` is `Bearer <secret>`, compared in constant time.
 */
export function hasBearerSecret(
    header: string | undefined,
    secret: string,
): boolean {
    const expected = Buffer.from(`Bearer ${secret}`);
    const given = Buffer.from(header ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
}
