import { createHmac, timingSafeEqual } from "node:crypto";

import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { z } from "zod";

import {
    chatAwarenessSchema,
    documentAwarenessSchema,
} from "./awareness-schema.js";

// y-websocket's message types (bin/utils.cjs) and y-protocols' sync steps.
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;
const SYNC_STEP_1 = 0;
// Ours, not y-websocket's: a renewed ticket for the open socket. Sent by
// `src/features/collab/lib/ticket-renewal.ts` in the app.
const MESSAGE_TICKET = 100;

/** A real state is under 1 KB, or about 3 KB with the longest picture URL. */
const AWARENESS_MAX_BYTES = 16 * 1024;

export interface CollabGrant {
    userId: string;
    readOnly: boolean;
    /** Epoch ms; the socket closes then unless the ticket is renewed. */
    expiresAt: number;
    /**
     * The name and picture to show for this user. Missing in presence tickets
     * and in those of an app older than this server.
     */
    person?: { name: string; image: string | null };
}

/**
 * Checks a ticket the app signed for one room (`src/lib/collab-token.ts` in
 * the app). Format: `base64url(JSON {r, u, a, e, n?, i?})` + `.` +
 * `base64url(HMAC-SHA256(secret, first part))`, where `r` is the room, `u`
 * the user id, `a` "rw" or "ro", `e` the expiry in epoch seconds, `n` the
 * user's name and `i` their picture URL or null.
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

    const { r, u, a, e, n, i } = body as Record<string, unknown>;
    if (
        r !== room ||
        typeof u !== "string" ||
        (a !== "rw" && a !== "ro") ||
        typeof e !== "number" ||
        e * 1000 <= now
    ) {
        return null;
    }

    return {
        userId: u,
        readOnly: a === "ro",
        expiresAt: e * 1000,
        ...(typeof n === "string" && {
            person: { name: n, image: typeof i === "string" ? i : null },
        }),
    };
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

/** What one tab publishes in a presence room (`presenceStateSchema` in the app). */
const presenceAwarenessSchema = z.object({
    presence: z.object({
        userId: z.string().min(1).max(64),
        // The app knows the values; a new one needs no change here.
        status: z.string().max(32),
        statusAt: z.number().int().nonnegative(),
        idle: z.boolean(),
    }),
});

/** `user` under the ticket's name and picture, whatever the client sent. */
function asTicketed<T extends { user: object }>(
    state: T,
    person: CollabGrant["person"],
): T {
    if (!person) return state;
    const { name, image } = person;
    return { ...state, user: { ...state.user, name, avatarUrl: image } };
}

/**
 * The awareness state as the grant's user may have it relayed in this kind of
 * room, or null if it is malformed or names someone else. Unknown fields are
 * left out, and the name and picture are the ticket's.
 * A read-only client has no cursor and is never typing; those are cleared,
 * not refused, or a member who is made a guest while typing would vanish.
 */
function relayedState(
    room: string,
    { userId, readOnly, person }: CollabGrant,
    state: unknown,
): object | null {
    if (room.startsWith("presence:")) {
        const { data } = presenceAwarenessSchema.safeParse(state);
        return data?.presence.userId === userId ? data : null;
    }
    if (room.startsWith("chat:")) {
        const { data } = chatAwarenessSchema.safeParse(state);
        if (data?.user.id !== userId) return null;
        const named = asTicketed(data, person);
        return readOnly ? { ...named, typing: { typingAt: 0 } } : named;
    }
    const { data } = documentAwarenessSchema.safeParse(state);
    if (data?.user.id !== userId) return null;
    const named = asTicketed(data, person);
    return readOnly ? { ...named, cursor: null } : named;
}

/**
 * A per-connection check that returns the message to pass on, or null to drop
 * it. Each connection may publish awareness for one client id only, the first
 * it announces with the ticket's user in it (and that `claim` grants), and
 * only with that user's state (or null, when it leaves). Any message that
 * touches another client id, names someone else or holds a malformed state
 * (`relayedState`) is dropped whole; the connection stays open.
 *
 * Two reasons for the ownership rule. A client could otherwise take over a
 * teammate's entry (reuse their client id with a higher clock) or publish a
 * state in their name. And browsers echo: tabs of one browser hear each other
 * over BroadcastChannel, and y-websocket's client forwards what it hears to
 * the server. y-websocket's server ties a client id to the socket that names
 * it first, so a tab's entry could belong to its neighbour's socket and
 * outlive the tab by the 30 s awareness timeout. Dropping echoes costs
 * nothing: the server already relays each client's own update to everyone.
 */
export function createAwarenessGuard(
    room: string,
    claim: (clientId: number) => boolean,
): (message: Uint8Array, grant: CollabGrant) => Uint8Array | null {
    let ownClientId: number | null = null;

    return (message, grant) => {
        try {
            const decoder = decoding.createDecoder(message);
            if (decoding.readVarUint(decoder) !== MESSAGE_AWARENESS) {
                return message;
            }
            if (message.length > AWARENESS_MAX_BYTES) return null;

            const update = decoding.createDecoder(
                decoding.readVarUint8Array(decoder),
            );
            const count = decoding.readVarUint(update);
            const entries: Array<{
                clientId: number;
                clock: number;
                state: object | null;
            }> = [];
            for (let i = 0; i < count; i++) {
                const clientId = decoding.readVarUint(update);
                const clock = decoding.readVarUint(update);
                const sent: unknown = JSON.parse(
                    decoding.readVarString(update),
                );
                // null: the client leaving
                const state =
                    sent === null ? null : relayedState(room, grant, sent);
                if (sent !== null && state === null) return null;
                entries.push({ clientId, clock, state });
            }

            const relayed = encoding.createEncoder();
            encoding.writeVarUint(relayed, count);
            for (const { clientId, clock, state } of entries) {
                if (ownClientId === null && state !== null && claim(clientId)) {
                    ownClientId = clientId;
                }
                if (clientId !== ownClientId) return null;
                encoding.writeVarUint(relayed, clientId);
                encoding.writeVarUint(relayed, clock);
                encoding.writeVarString(relayed, JSON.stringify(state));
            }

            const encoder = encoding.createEncoder();
            encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
            encoding.writeVarUint8Array(
                encoder,
                encoding.toUint8Array(relayed),
            );
            return encoding.toUint8Array(encoder);
        } catch {
            return null;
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
