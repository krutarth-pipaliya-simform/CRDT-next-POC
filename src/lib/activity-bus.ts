import type { ActivityPayload } from "@/features/activity/types";
import { KeyedBus } from "@/lib/keyed-bus";

import "server-only";

/**
 * Per-workspace hub behind the activity stream
 * (`/api/workspaces/[workspaceId]/activity/stream`): `recordActivity`
 * publishes each event under its workspace id.
 */
class ActivityBus extends KeyedBus<ActivityPayload> {
    constructor() {
        super("ActivityBus");
    }
}

// Survive Next.js dev-server hot reloads so open SSE connections keep their subscription
export const activityBus: ActivityBus =
    globalThis.activityBus ?? new ActivityBus();

if (process.env.NODE_ENV !== "production") {
    globalThis.activityBus = activityBus;
}

export type { ActivityBus };
