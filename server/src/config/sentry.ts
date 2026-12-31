import {
    captureException,
    contextLinesIntegration,
    dedupeIntegration,
    eventFiltersIntegration,
    flush,
    functionToStringIntegration,
    init,
    linkedErrorsIntegration,
    nodeContextIntegration,
    onUncaughtExceptionIntegration,
    onUnhandledRejectionIntegration,
    type ErrorEvent,
} from "@sentry/node";
import { z } from "zod";

import { scrubSentryData, sentryScrubIntegration } from "./sentry-scrub.js";

/**
 * Error monitoring (FR-23), off without COLLAB_SENTRY_DSN. `index.ts` imports
 * this file first, so a failing start (bad configuration) is reported too.
 */

const optional = <T extends z.ZodType>(schema: T) =>
    z.preprocess(
        (value) =>
            typeof value === "string" && value.trim() === ""
                ? undefined
                : value,
        schema.optional().catch(undefined),
    );

/** Like the app's `sentry-config.ts`, a malformed value never throws. */
const config = z
    .object({
        dsn: optional(z.url()),
        environment: optional(z.string().trim()),
        release: optional(z.string().trim()),
    })
    .parse({
        dsn: process.env.COLLAB_SENTRY_DSN,
        environment: process.env.SENTRY_ENVIRONMENT,
        release: process.env.SENTRY_RELEASE,
    });

/** How long a stopping process may wait for events that are still on the way. */
const FLUSH_TIMEOUT_MS = 1000;

/** A room ticket as `collab-token.ts` signs it: `base64url({"r":…}).signature`. */
const TICKET = /\beyJ[\w-]{10,}\.[\w-]{20,}/g;

/**
 * On top of the app's scrubbing: tickets without a name next to them, and
 * document or chat text. `JSON.parse` quotes its input in the error message,
 * and a thrown object is attached whole as `extra`.
 */
function beforeSend(event: ErrorEvent): ErrorEvent {
    delete event.extra;
    if (event.message) {
        event.message = event.message.replace(TICKET, "[ticket]");
    }
    for (const exception of event.exception?.values ?? []) {
        exception.value =
            exception.type === "SyntaxError"
                ? "[message withheld: it can quote user content]"
                : exception.value?.replace(TICKET, "[ticket]");
    }
    return scrubSentryData(event);
}

if (config.dsn) {
    init({
        dsn: config.dsn,
        environment:
            config.environment ??
            (process.env.NODE_ENV === "production"
                ? "production"
                : "development"),
        release: config.release,
        // Named one by one, because the defaults also record console output,
        // requests with their URLs and local variables. Room tickets are in the
        // URLs, document and chat content is in the variables.
        defaultIntegrations: false,
        integrations: [
            sentryScrubIntegration,
            eventFiltersIntegration(),
            functionToStringIntegration(),
            linkedErrorsIntegration(),
            dedupeIntegration(),
            contextLinesIntegration(),
            nodeContextIntegration(),
            onUncaughtExceptionIntegration(),
            // "strict" ends the process, as Node does without Sentry.
            onUnhandledRejectionIntegration({ mode: "strict" }),
        ],
        // Errors only: no tracing, whatever SENTRY_TRACES_SAMPLE_RATE says.
        tracesSampleRate: 0,
        enableRuntimeChannelInjection: false,
        maxBreadcrumbs: 0,
        // The same as the app's SENTRY_DATA_COLLECTION.
        dataCollection: {
            userInfo: false,
            cookies: false,
            httpHeaders: false,
            httpBodies: [],
            urlQueryParams: false,
            databaseQueryData: false,
            queues: false,
            stackFrameVariables: false,
        },
        shutdownTimeout: FLUSH_TIMEOUT_MS,
        beforeSend,
    });
}

/**
 * Browsers reconnect every few seconds, so one broken room would repeat its
 * error without end: each label sends at most this many events a minute.
 */
const MAX_REPORTS_PER_MINUTE = 5;
const recentReports = new Map<string, { since: number; count: number }>();

function mayReport(label: string): boolean {
    const now = Date.now();
    const recent = recentReports.get(label);
    if (!recent || now - recent.since >= 60_000) {
        recentReports.set(label, { since: now, count: 1 });
        return true;
    }
    recent.count += 1;
    return recent.count <= MAX_REPORTS_PER_MINUTE;
}

/**
 * Logs an unexpected failure and sends it to Sentry; without a DSN it only
 * logs. `label` must be a constant. What a client can cause (a refused ticket,
 * a malformed frame or body, a lost connection) must not come here.
 */
export function reportError(label: string, error: unknown): void {
    console.error(label, error);
    try {
        if (mayReport(label)) {
            captureException(error, { tags: { source: label } });
        }
    } catch {
        // Monitoring must never break the server.
    }
}

/** Waits briefly for unsent events; at once when there are none. */
export async function flushReports(): Promise<void> {
    if (!config.dsn) return;
    try {
        await flush(FLUSH_TIMEOUT_MS);
    } catch {
        // Shutting down matters more.
    }
}
