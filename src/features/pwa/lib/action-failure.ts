import { unstable_rethrow } from "next/navigation";

import { isNetworkError } from "@/lib/network-error";
import { reportCallFailure } from "@/lib/report-error";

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
        reportCallFailure("[action] failed", error);
        return {
            success: false,
            error: "This was not saved because of a server problem. Try again in a moment.",
        };
    }
}
