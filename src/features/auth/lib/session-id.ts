import type { JWT } from "next-auth/jwt";

/**
 * The token of a new sign-in. Each one gets its own random `sessionId`, even
 * for the same person, because the service worker ties the pages it saves to
 * it: two sign-ins sharing an id would share those pages (FR-22).
 */
export function startSession(
    token: JWT,
    userId: string,
    sessionVersion = 0,
): JWT {
    return {
        ...token,
        id: userId,
        sessionVersion,
        userCheckedAt: Date.now(),
        sessionId: crypto.randomUUID(),
    };
}

/**
 * The id of a running session. One from before sign-ins had an id falls back
 * to the user id, which does not change between requests either.
 */
export function sessionIdOf(token: JWT, userId: string): string {
    return token.sessionId ?? userId;
}
