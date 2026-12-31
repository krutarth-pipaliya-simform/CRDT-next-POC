import { DEFAULT_LOGIN_REDIRECT } from "@/lib/routes";

/** Longest path carried through sign-in; it also travels in an email link. */
const MAX_LENGTH = 2048;

/** Only used to resolve paths; `.invalid` never names a real site. */
const BASE = "https://return-path.invalid";

/**
 * The path to send someone back to after signing in, or null when the value
 * is not a plain path on this site.
 *
 * `callbackUrl` comes from the address bar, so anyone can put anything in a
 * link to /login. Browsers read `//host`, `/\host` and `/<tab>/host` as
 * another site, and `/.//host` turns into `//host` once dots are resolved.
 */
export function safeReturnPath(value: unknown): string | null {
    if (typeof value !== "string" || value.length > MAX_LENGTH) return null;
    if (!value.startsWith("/")) return null;
    // Backslashes, whitespace and control characters never appear unencoded
    // in a path this app builds.
    if (/[\\\s\p{Cc}]/u.test(value)) return null;

    let url: URL;
    try {
        url = new URL(value, BASE);
    } catch {
        return null;
    }
    // Encoded slashes are harmless here, but something downstream may decode.
    if (url.origin !== BASE || /^\/(?:\/|\\|%2f|%5c)/i.test(url.pathname)) {
        return null;
    }
    return url.pathname + url.search + url.hash;
}

/** `path` with the return path as `callbackUrl`, when there is a valid one. */
export function withReturnPath(path: string, returnTo: unknown): string {
    const safe = safeReturnPath(returnTo);
    if (!safe) return path;
    const separator = path.includes("?") ? "&" : "?";
    return `${path}${separator}callbackUrl=${encodeURIComponent(safe)}`;
}

/** The workspace a path on this site belongs to, or null. */
export function workspaceIdOf(path: string): string | null {
    // Ids are cuids; no other first segment looks like one (`sw.js` relies
    // on the same).
    return /^\/(c[a-z0-9]{20,})(?=[/?#]|$)/.exec(path)?.[1] ?? null;
}

/**
 * Where a sign-in should lead for this `callbackUrl`. A link into a workspace
 * may come from whoever used the browser before, so it goes through
 * `/continue`, which knows who signed in and whether they can open it.
 */
export function afterSignInPath(returnTo: unknown): string {
    const safe = safeReturnPath(returnTo);
    if (!safe) return DEFAULT_LOGIN_REDIRECT;
    return workspaceIdOf(safe) ? withReturnPath("/continue", safe) : safe;
}
