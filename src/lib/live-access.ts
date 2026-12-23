import "server-only";

/**
 * How long a live connection (a collaboration socket, an event stream) may
 * stay open without a new access check, and so the longest that someone who
 * lost access can keep one.
 */
const LIVE_ACCESS_TTL_SECONDS = 5 * 60;

/**
 * Tests shorten it with `LIVE_ACCESS_TEST_TTL_SECONDS` rather than wait five
 * minutes; it can never lengthen it, and production ignores it.
 */
export function liveAccessTtlSeconds(): number {
    const override = Number(process.env.LIVE_ACCESS_TEST_TTL_SECONDS);
    if (process.env.NODE_ENV === "production" || !(override > 0)) {
        return LIVE_ACCESS_TTL_SECONDS;
    }
    return Math.min(override, LIVE_ACCESS_TTL_SECONDS);
}
