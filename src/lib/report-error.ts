import { captureException } from "@sentry/nextjs";

import { isCutOffResponse, isNetworkError } from "@/lib/network-error";
import { removeQueryValues } from "@/lib/query-values";

export interface ReportErrorContext {
    /** Added as a Sentry tag, so a workspace's failures can be filtered. */
    workspaceId?: string;
    /** Non-sensitive details worth having next to the stack. */
    extra?: Record<string, unknown>;
    /**
     * For failures that repeat (a retry loop, an outage every render runs
     * into): one event per key and kind of error (its code, or else its name)
     * each `REPEAT_INTERVAL_MS`, per process or page. Every occurrence is still
     * logged. If strangers can cause the failure with their own input, that
     * needs a key of its own, or they could hide a real one.
     */
    throttleKey?: string;
}

export const REPEAT_INTERVAL_MS = 10 * 60_000;
const MAX_THROTTLE_KEYS = 1000;

/** When each throttle key was last sent, oldest first. */
const lastSentAt = new Map<string, number>();

function kindOf(error: unknown): string {
    if (!(error instanceof Error)) return "";
    return "code" in error && error.code ? String(error.code) : error.name;
}

function isRepeat(key: string): boolean {
    const now = Date.now();
    const sentAt = lastSentAt.get(key);
    if (sentAt !== undefined && now - sentAt < REPEAT_INTERVAL_MS) return true;

    lastSentAt.delete(key);
    lastSentAt.set(key, now);
    if (lastSentAt.size > MAX_THROTTLE_KEYS) {
        const [oldest] = lastSentAt.keys();
        if (oldest !== undefined) lastSentAt.delete(oldest);
    }
    return false;
}

/**
 * Logs an unexpected failure and sends it to Sentry. Every `catch` that turns
 * an exception into a readable error result calls this instead of
 * `console.error`, so monitoring has one entry point.
 *
 * Only report what is a bug or an outage: validation errors, auth refusals and
 * an unconfigured integration are expected and must not reach here. Without a
 * DSN the Sentry call is a no-op and this is exactly `console.error`.
 */
export function reportError(
    label: string,
    error: unknown,
    context: ReportErrorContext = {},
): void {
    try {
        removeQueryValues(error);
    } catch {
        // A frozen error cannot be changed. Reporting must not throw for that.
    }
    console.error(label, error);
    if (
        context.throttleKey &&
        isRepeat(`${context.throttleKey}:${kindOf(error)}`)
    ) {
        return;
    }

    try {
        captureException(error, {
            tags: {
                source: label,
                ...(context.workspaceId
                    ? { workspace_id: context.workspaceId }
                    : {}),
            },
            extra: context.extra,
        });
    } catch {
        // Monitoring must never fail the request that is being reported.
    }
}

/**
 * Whether the browser is the first to know about an error. Not when it has a
 * `digest`: the server threw it and `onRequestError` captured it there (Next's
 * redirects carry one too). Losing the connection is not a bug, and neither is
 * calling an action of an earlier deployment.
 */
function isNewInBrowser(error: unknown): boolean {
    const hasDigest =
        typeof error === "object" &&
        error !== null &&
        "digest" in error &&
        Boolean(error.digest);
    return !(
        hasDigest ||
        isNetworkError(error) ||
        isCutOffResponse(error) ||
        (error instanceof Error && error.name === "UnrecognizedActionError")
    );
}

/**
 * For a browser `catch` around a Server Action call or other browser work
 * that shows a message instead. Skips what is expected or already reported
 * (see `isNewInBrowser`), and sends one event per label however often the
 * call is retried.
 */
export function reportCallFailure(
    label: string,
    error: unknown,
    context: Omit<ReportErrorContext, "throttleKey"> = {},
): void {
    if (!navigator.onLine || !isNewInBrowser(error)) {
        console.warn(label, error);
        return;
    }
    reportError(label, error, { ...context, throttleKey: label });
}

/**
 * Reports an error an `error.tsx` / `global-error.tsx` boundary caught, once.
 *
 * An error with a `digest` was thrown on the server, where `onRequestError`
 * has already captured it; the browser only has the redacted copy, so sending
 * it again would double-count. An error without one happened in the browser,
 * and is reported unless it only says the connection was lost.
 */
export function reportBoundaryError(
    error: Error & { digest?: string },
    boundary: string,
): void {
    if (!isNewInBrowser(error)) return;

    try {
        captureException(error, { tags: { source: boundary } });
    } catch {
        // Monitoring must never break the error screen itself.
    }
}
