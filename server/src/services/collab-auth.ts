import { createHmac, timingSafeEqual } from "node:crypto";

import * as decoding from "lib0/decoding";

// y-websocket's message types (bin/utils.cjs) and y-protocols' sync steps.
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;
const SYNC_STEP_1 = 0;
// Ours, not y-websocket's: a renewed ticket for the open socket. Sent by
// `src/features/collab/lib/ticket-renewal.ts` in the app.
const MESSAGE_TICKET = 100;

export interface CollabGrant {
    userId: string;
    readOnly: boolean;
    /** Epoch ms; the socket closes then unless the ticket is renewed. */
    expiresAt: number;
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

    return { userId: u, readOnly: a === "ro", expiresAt: e * 1000 };
}

/**
 * True for the messages a read-only client may send: sync step 1 (asking for
 * the document), awareness (presence) and awareness queries. Everything else,
 * including sync step 2 and updates, changes the document and is dropped.
 *
 * Decoded with lib0's `readVarUint`, exactly as y-websocket reads them: a
 * byte check would miss non-canonical encodings (`[0x80, 0x00]` is also 0)
 * that y-websocket still accepts. A message that does not decode is refused.
 */
export function isReadOnlyMessage(message: Uint8Array): boolean {
    try {
        const decoder = decoding.createDecoder(message);
        const messageType = decoding.readVarUint(decoder);
        if (messageType === MESSAGE_AWARENESS) return true;
        if (messageType === MESSAGE_QUERY_AWARENESS) return true;
        if (messageType !== MESSAGE_SYNC) return false;
        return decoding.readVarUint(decoder) === SYNC_STEP_1;
    } catch {
        return false;
    }
}

/**
 * The ticket in a renewal message (byte 100, then the token as ASCII), or null
 * for every other message.
 */
export function readTicketMessage(message: Uint8Array): string | null {
    if (message[0] !== MESSAGE_TICKET) return null;
    return Buffer.from(message.subarray(1)).toString("latin1");
}

/** Whose awareness entry this is, by the field its kind of room publishes. */
function awarenessUserId(room: string, state: unknown): unknown {
    const { presence, user } = state as {
        presence?: { userId?: unknown };
        user?: { id?: unknown };
    };
    return room.startsWith("presence:") ? presence?.userId : user?.id;
}

/**
 * A per-connection check: each connection may publish awareness for one
 * client id only, the first it announces with the ticket's user in it (and
 * that `claim` grants), and only with that user's state (or null, when it
 * leaves). Any message that touches another client id or names someone else
 * is dropped whole.
 *
 * Two reasons. A client could otherwise take over a teammate's entry (reuse
 * their client id with a higher clock) or publish a state in their name. And
 * browsers echo: tabs of one browser hear each other over BroadcastChannel,
 * and y-websocket's client forwards what it hears to the server. y-websocket's
 * server ties a client id to the socket that names it first, so a tab's entry
 * could belong to its neighbour's socket and outlive the tab by the 30 s
 * awareness timeout. Dropping echoes costs nothing: the server already relays
 * each client's own update to everyone.
 */
export function createAwarenessGuard(
    room: string,
    userId: string,
    claim: (clientId: number) => boolean,
): (message: Uint8Array) => boolean {
    let ownClientId: number | null = null;

    return (message) => {
        try {
            const decoder = decoding.createDecoder(message);
            if (decoding.readVarUint(decoder) !== MESSAGE_AWARENESS) {
                return true;
            }

            const update = decoding.createDecoder(
                decoding.readVarUint8Array(decoder),
            );
            const count = decoding.readVarUint(update);
            const entries: Array<{ clientId: number; own: boolean | null }> =
                [];
            for (let i = 0; i < count; i++) {
                const clientId = decoding.readVarUint(update);
                decoding.readVarUint(update); // clock
                const state: unknown = JSON.parse(
                    decoding.readVarString(update),
                );
                // null: the client leaving; true: this user's own state
                entries.push({
                    clientId,
                    own:
                        state === null
                            ? null
                            : awarenessUserId(room, state) === userId,
                });
            }

            for (const entry of entries) {
                if (entry.own === false) return false;
                if (
                    ownClientId === null &&
                    entry.own === true &&
                    claim(entry.clientId)
                ) {
                    ownClientId = entry.clientId;
                }
                if (entry.clientId !== ownClientId) return false;
            }
            return true;
        } catch {
            return false;
        }
    };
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
