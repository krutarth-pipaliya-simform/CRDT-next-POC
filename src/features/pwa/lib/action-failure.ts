import { unstable_rethrow } from "next/navigation";

import {
    isCutOffResponse,
    isNetworkError,
    isOutdatedPageError,
} from "@/lib/network-error";
import { reportCallFailure } from "@/lib/report-error";

/** For `check`, when doing the same thing twice does no harm. */
export const SAFE_TO_RETRY = "It is safe to try again.";

export interface CallFailureText {
    /** What did not happen, said only when that is certain. */
    outcome: string;
    /**
     * Said when the server may have finished without the answer arriving: how
     * to find out before trying again, or `SAFE_TO_RETRY`.
     */
    check: string;
    /** Whether a reload would lose text that is worth copying first. */
    hasText?: boolean;
}

/**
 * Words the failure of a Server Action call. An error only proves that no
 * answer came, so "it did not happen" is said in two cases: the browser was
 * offline from start to end, or the server no longer knows the action.
 */
export function describeCallFailure(
    error: unknown,
    startedOffline: boolean,
    { outcome, check, hasText = false }: CallFailureText,
): string {
    if (isOutdatedPageError(error)) {
        const reload = hasText
            ? "Copy your text, then reload the page and try again."
            : "Reload the page and try again.";
        return `The app was updated, so ${outcome}. ${reload}`;
    }
    const isLost = isNetworkError(error) || isCutOffResponse(error);
    if (isLost && startedOffline && !navigator.onLine) {
        return `You are offline, so ${outcome}. Try again when you are connected.`;
    }
    const cause = isLost
        ? "The connection was lost"
        : "There was a server problem";
    return `${cause}, so we cannot tell whether this went through. ${check}`;
}

export interface SettleActionOptions<
    Extra extends object,
> extends CallFailureText {
    /**
     * Names the call in logs and Sentry, such as "[workspace] create". One of
     * its own for every action: repeats are throttled by it, so a shared name
     * would let one failure hide another.
     */
    name: string;
    /** What the action's own failure has besides `error`, such as typed text. */
    extra?: Extra;
}

/**
 * Turns a Server Action call that threw into its own failure result, so a
 * lost connection is a message and not the page's error boundary. Redirects
 * and the like, which Next.js also throws, pass through.
 */
export async function settleAction<T, Extra extends object = object>(
    call: Promise<T>,
    { name, extra, ...text }: SettleActionOptions<Extra>,
): Promise<T | ({ success: false; error: string } & Extra)> {
    // Read in the same tick as the call was made.
    const startedOffline = !navigator.onLine;
    try {
        return await call;
    } catch (error) {
        unstable_rethrow(error);
        reportCallFailure(`${name} call failed`, error);
        return {
            success: false,
            error: describeCallFailure(error, startedOffline, text),
            ...(extra as Extra),
        };
    }
}
