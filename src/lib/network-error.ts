/**
 * True when a Server Action or fetch failed because the request never got an
 * answer. Browsers throw a TypeError for that; an answer the client could
 * not use (a 500, a failed render) is a different kind of error. Chrome words it
 * its own way for a service worker script.
 */
export function isNetworkError(error: unknown): boolean {
    return (
        error instanceof TypeError &&
        /failed to fetch|networkerror|load failed|network request failed|network connection was lost|unknown error occurred when fetching the script/i.test(
            error.message,
        )
    );
}

/** True when the connection dropped while the answer was being read. */
export function isCutOffResponse(error: unknown): boolean {
    return (
        error instanceof Error &&
        /^(?:connection closed\.?|network error)$/i.test(error.message)
    );
}

/** True when the page is from an earlier deployment, whose action is gone. */
export function isOutdatedPageError(error: unknown): boolean {
    return error instanceof Error && error.name === "UnrecognizedActionError";
}
