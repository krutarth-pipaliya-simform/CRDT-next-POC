/**
 * Removes secrets and personal data from everything sent to Sentry.
 *
 * `dataCollection` stops the SDK from attaching cookies, headers and query
 * strings, but URLs still reach events in other places: the request URL and
 * transaction name, span attributes such as `url.full`, navigation and fetch
 * breadcrumbs, and the `request_path` context. Some of those URLs are secrets:
 *
 * - `/invite/<token>` works like a password: anyone signed in who has it can
 *   join the workspace.
 * - `?token=` on `/reset-password` and `/verify-email` resets a password or
 *   verifies an account.
 * - A Web Push endpoint (`https://fcm.googleapis.com/fcm/send/<id>`) is all
 *   it takes to address someone's browser.
 *
 * Error messages can also carry email addresses (a mail server's "recipient
 * rejected" reply quotes the address). Every string in an event, transaction
 * or breadcrumb goes through `scrubText` before it leaves the process.
 */

const INVITE_PATH = /(\/invite\/)[^/?#\s"'<>]+/g;
const TOKEN_QUERY = /([?&](?:token|code)=)[^&#\s"'<>]+/gi;
const PUSH_ENDPOINT =
    /(https:\/\/(?:fcm\.googleapis\.com|[\w.-]+\.(?:push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\/)[^\s"'<>]+/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Objects nested deeper than this are dropped rather than walked. */
const MAX_DEPTH = 12;

export function scrubText(text: string): string {
    return text
        .replace(INVITE_PATH, "$1[token]")
        .replace(PUSH_ENDPOINT, "$1[endpoint]")
        .replace(TOKEN_QUERY, "$1[Filtered]")
        .replace(EMAIL, "[email]");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function scrubValue(value: unknown, depth: number): unknown {
    if (typeof value === "string") return scrubText(value);
    if (depth > MAX_DEPTH) return undefined;
    if (Array.isArray(value)) {
        return value.map((item) => scrubValue(item, depth + 1));
    }
    if (isPlainObject(value)) {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = scrubValue(item, depth + 1);
        }
        return result;
    }
    // Numbers, booleans and class instances (Dates, Errors) pass unchanged.
    return value;
}

/**
 * Returns a scrubbed copy of a Sentry event, transaction or breadcrumb. Used
 * as `beforeSend`, `beforeSendTransaction` and `beforeBreadcrumb`.
 */
export function scrubSentryData<T>(data: T): T {
    return scrubValue(data, 0) as T;
}

/** Spread into every `Sentry.init` (browser, Node and edge). */
export const SENTRY_SCRUB_HOOKS = {
    beforeSend: scrubSentryData,
    beforeSendTransaction: scrubSentryData,
    beforeBreadcrumb: scrubSentryData,
};
