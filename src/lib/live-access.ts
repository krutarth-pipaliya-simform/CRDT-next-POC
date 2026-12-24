import "server-only";

/**
 * How long a live connection (a collaboration socket, an event stream) may
 * stay open without a new access check, and so the longest that someone who
 * lost access can keep one.
 */
const LIVE_ACCESS_TTL_SECONDS = 5 * 60;

/** Older only while the database cannot be asked (see `session-check.ts`). */
const MAX_SESSION_CHECK_AGE_SECONDS = 60;

/**
 * Tests shorten it with `LIVE_ACCESS_TEST_TTL_SECONDS` rather than wait five
 * minutes; it can never lengthen it, and production ignores it.
 *
 * `checkedAt` is `Session.checkedAt`. A session may have ended since then, so
 * the limit counts from that check, not from now.
 */
export function liveAccessTtlSeconds(
    checkedAt?: number,
    now = Date.now(),
): number {
    const age = checkedAt === undefined ? 0 : (now - checkedAt) / 1000;
    const limit =
        LIVE_ACCESS_TTL_SECONDS -
        Math.ceil(Math.min(Math.max(age, 0), MAX_SESSION_CHECK_AGE_SECONDS));
    const override = Number(process.env.LIVE_ACCESS_TEST_TTL_SECONDS);
    if (process.env.NODE_ENV === "production" || !(override > 0)) {
        return limit;
    }
    return Math.min(override, limit);
}
