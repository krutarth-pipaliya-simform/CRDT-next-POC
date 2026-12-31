import { AsyncLocalStorage } from "node:async_hooks";

import { cache } from "react";
import type { JWT } from "next-auth/jwt";

import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

/** Shared within one page render, where many components call `auth()`. */
const readSessionVersion = cache(async (userId: string) => {
    return await db.user.findUnique({
        where: { id: userId },
        select: { sessionVersion: true },
    });
});

/**
 * How long a session may go between checks against its user. A JWT is never
 * looked up on its own, so this is how long a session can outlive its user or
 * the password it was signed in with.
 */
export const USER_RECHECK_MS = 60_000;

interface Renewal {
    userId: string;
    sessionVersion: number;
}

const renewals = new AsyncLocalStorage<Renewal>();
/** Set while checks are forced; holds what `noteVersion` was given. */
const forcedChecks = new AsyncLocalStorage<Map<string, number>>();

/**
 * Runs `renew` with this user's session moved to the version their own
 * password change just made. The version travels outside the request, because
 * the `jwt` callback cannot tell a server-side update from one that a browser
 * posts to `/api/auth/session`.
 */
export function withRenewedSession<T>(
    renewal: Renewal,
    renew: () => Promise<T>,
): Promise<T> {
    return renewals.run(renewal, renew);
}

/**
 * Runs `handle` with every session checked now, however recent its last check.
 * An OAuth sign-in links the account to whoever the session cookie names, and
 * that must not work for a session that a new password already ended.
 */
export function withForcedCheck<T>(handle: () => Promise<T>): Promise<T> {
    return forcedChecks.run(new Map(), handle);
}

/**
 * Remembers, for the rest of a `withForcedCheck` request, the session version a
 * user had when the request established that it acts for them. Auth.js hands no
 * version to the adapter's `linkAccount`, which must compare it. Note only the
 * version that came with that proof (the session's own, or the read that found
 * the address), never a later one.
 */
export function noteVersion(userId: string, sessionVersion: number): void {
    forcedChecks.getStore()?.set(userId, sessionVersion);
}

/** What `noteVersion` was given for this user, in this request. */
export function notedVersion(userId: string): number | undefined {
    return forcedChecks.getStore()?.get(userId);
}

/**
 * The token if its session still stands, else null: its user is gone, or got a
 * new password after it was signed in.
 *
 * Reads the database only for a token last checked over `USER_RECHECK_MS` ago.
 * Pages and route handlers see the cookie as it was sent, not as the proxy
 * renewed it, so a request that arrives with an old one reads more than once.
 *
 * The token's own version is only ever compared, never brought up to date, so
 * a request that overlaps a password change cannot save an old session.
 */
export async function checkSession(token: JWT): Promise<JWT | null> {
    const userId = token.id ?? token.sub;
    if (!userId) return null;

    const now = Date.now();
    const renewal = renewals.getStore();
    if (renewal?.userId === userId) {
        return {
            ...token,
            sessionVersion: renewal.sessionVersion,
            userCheckedAt: now,
        };
    }

    const isRecent = now - (token.userCheckedAt ?? 0) <= USER_RECHECK_MS;
    if (isRecent && !forcedChecks.getStore()) return token;

    // Sessions from before versions existed count as version 0.
    const version = token.sessionVersion ?? 0;
    try {
        const user = await readSessionVersion(userId);
        if (!user || user.sessionVersion !== version) return null;
        noteVersion(userId, version);
        return { ...token, userCheckedAt: now };
    } catch (error) {
        // Keep the session and retry on the next request: ending it here would
        // sign everyone out during a database blip.
        reportError("[auth] session user check failed", error);
        return token;
    }
}
