import "server-only";

import { createHmac } from "node:crypto";

import type { CollabTicket } from "@/lib/collab-rooms";
import { liveAccessTtlSeconds } from "@/lib/live-access";

/**
 * Used when `COLLAB_SECRET` is unset outside production, so `npm run dev` and
 * the e2e run need no setup. `server/src/config/env.ts` falls back to the same
 * value under the same condition.
 */
export const DEV_COLLAB_SECRET = "dev-only-collab-secret";

/** The token travels in a URL, so a longer picture URL is left out of it. */
const TICKET_IMAGE_MAX = 512;
/** `NAME_MAX` in `src/schemas/awareness.ts`. */
const TICKET_NAME_MAX = 100;

export type CollabAccess = "read-write" | "read-only";

export interface CollabGrant {
    room: string;
    userId: string;
    access: CollabAccess;
    /**
     * What others see in the room. The server puts these in place of whatever
     * the client publishes. Presence rooms show neither and leave them out.
     */
    person?: { name: string; image: string | null };
    /** `Session.checkedAt` of the session that asks. */
    sessionCheckedAt?: number;
}

export function collabSecret(): string {
    const configured = process.env.COLLAB_SECRET;
    if (configured) return configured;
    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "COLLAB_SECRET must be set in production (the same value as the collaboration server's COLLAB_SECRET).",
        );
    }
    return DEV_COLLAB_SECRET;
}

/**
 * Signs a ticket for one room. Format, which `server/src/services/collab-auth.ts`
 * verifies: `base64url(JSON {r: room, u: userId, a: "rw" | "ro", e: expiry in
 * epoch seconds, n?: name, i?: picture URL or null})` + `.` +
 * `base64url(HMAC-SHA256(secret, first part))`.
 *
 * The collaboration server closes a socket whose ticket ran out, so the
 * browser renews it sooner (`startTicketRenewal`).
 */
export function signCollabTicket(
    grant: CollabGrant,
    { now = Date.now(), secret = collabSecret() } = {},
): CollabTicket {
    const lifetimeSeconds = liveAccessTtlSeconds(grant.sessionCheckedAt, now);
    const { person } = grant;
    const payload = Buffer.from(
        JSON.stringify({
            r: grant.room,
            u: grant.userId,
            a: grant.access === "read-only" ? "ro" : "rw",
            e: Math.floor(now / 1000) + lifetimeSeconds,
            ...(person && {
                n: person.name.slice(0, TICKET_NAME_MAX),
                i:
                    person.image && person.image.length <= TICKET_IMAGE_MAX
                        ? person.image
                        : null,
            }),
        }),
    ).toString("base64url");
    const signature = createHmac("sha256", secret)
        .update(payload)
        .digest("base64url");

    return {
        token: `${payload}.${signature}`,
        userId: grant.userId,
        lifetimeMs: lifetimeSeconds * 1000,
        readOnly: grant.access === "read-only",
    };
}
