import { init } from "@sentry/nextjs";

import { queryValuesIntegration } from "@/lib/query-values";
import {
    readServerSentryConfig,
    SENTRY_DATA_COLLECTION,
} from "@/lib/sentry-config";
import { SENTRY_SCRUB_HOOKS, sentryScrubIntegration } from "@/lib/sentry-scrub";

const config = readServerSentryConfig();

// No DSN, no SDK: the server runs exactly as it did before monitoring existed.
if (config.dsn) {
    init({
        dsn: config.dsn,
        environment: config.environment,
        release: config.release,
        tracesSampleRate: config.tracesSampleRate,
        dataCollection: SENTRY_DATA_COLLECTION,
        // Invite links, reset/verify tokens and email addresses never leave.
        ...SENTRY_SCRUB_HOOKS,
        integrations: [sentryScrubIntegration, queryValuesIntegration],
    });
}
