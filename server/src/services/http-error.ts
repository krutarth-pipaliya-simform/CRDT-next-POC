// Free of Express, whose types only `server/node_modules` has: the app's Jest
// tests and type-check load this file without that folder.
import { reportError } from "../config/sentry.js";

/**
 * Logs what a request failed with and returns the status to answer with. A
 * request Express could not read (malformed JSON, too large a body) carries its
 * own 4xx status and is the client's mistake; anything else is ours, a 500, and
 * is reported.
 */
export function handleHttpError(err: unknown): number {
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
        console.error("[HTTP Error]", err);
        return status;
    }
    reportError("[HTTP Error]", err);
    return 500;
}
