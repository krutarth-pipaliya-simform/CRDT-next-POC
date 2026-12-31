import type { ActivityPayload } from "@/features/activity/types";
import { KeyedBus } from "@/lib/keyed-bus";

import "server-only";

/**
 * Per-workspace hub behind the live activity
 * (`/api/live?activity=<workspaceId>`): `recordActivity`
 * publishes each event under its workspace id.
 */
class ActivityBus extends KeyedBus<ActivityPayload> {
    constructor() {
        super("ActivityBus");
    }
}

// One hub per process: survives dev-server hot reloads, so open SSE connections keep their subscription
export const activityBus: ActivityBus =
    globalThis.activityBus ?? new ActivityBus();

// Also in production: every module copy that imports this (server actions,
// route handlers) must publish to and read from the same hub.
globalThis.activityBus = activityBus;

export type { ActivityBus };
