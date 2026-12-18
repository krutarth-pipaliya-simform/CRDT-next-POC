/**
 * Returns `url` outside production and `undefined` in production.
 *
 * Verification and reset links carry a token that proves control of an
 * inbox. In development the forms show them as a quick link so nobody needs a
 * real mailbox; in production they reach the user only by email, whether or
 * not SMTP is configured. Handing one to whoever submitted the form would let
 * them verify, or take over, an address they do not own.
 */
export function devOnlyLink(url: string): string | undefined {
    return process.env.NODE_ENV !== "production" ? url : undefined;
}
