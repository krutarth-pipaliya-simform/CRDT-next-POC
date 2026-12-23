import { unstable_rethrow } from "next/navigation";

/**
 * True when a Server Action or fetch failed because the request never got an
 * answer. Browsers throw a TypeError for that; an answer the client could
 * not use (a 500, a failed render) is a different kind of error.
 */
export function isNetworkError(error: unknown): boolean {
    return (
        error instanceof TypeError &&
        /failed to fetch|networkerror|load failed|network request failed|network connection was lost/i.test(
            error.message,
        )
    );
}

/**
 * Turns a Server Action call that threw into its own failure result, so a
 * lost connection is a message and not the page's error boundary. Redirects
 * and the like, which Next.js also throws, pass through.
 */
export async function settleAction<T>(
    call: Promise<T>,
): Promise<T | { success: false; error: string }> {
    try {
        return await call;
    } catch (error) {
        unstable_rethrow(error);
        if (isNetworkError(error)) {
            return {
                success: false,
                error: "You are offline, so this was not saved. Try again when you are connected.",
            };
        }
        console.error("[action] failed", error);
        return {
            success: false,
            error: "This was not saved because of a server problem. Try again in a moment.",
        };
    }
}
