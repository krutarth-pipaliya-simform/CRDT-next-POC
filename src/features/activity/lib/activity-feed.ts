import { getActivityEventsForUser } from "@/features/activity/queries/get-activity-events";
import type { ActivityPayload } from "@/features/activity/types";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { activityBus } from "@/lib/activity-bus";
import { reportError } from "@/lib/report-error";
import type { SseChannel, SseFeed } from "@/lib/sse-stream";

import "server-only";

/**
 * Sends one workspace's activity (FR-13) to anyone who can open it, guests of
 * a public workspace included: first a `catch-up` frame with the latest
 * events, so what happened without a stream is not lost, then each new one.
 *
 * Access is checked at the start and on every `recheck`; without it the
 * reader gets `revoked` and this feed ends, while the stream goes on.
 */
export function subscribeActivityFeed(
    channel: SseChannel,
    userId: string,
    workspaceId: string,
): SseFeed {
    let isOpen = true;
    /** Events that wait for the `catch-up` frame; null once it is sent. */
    let held: ActivityPayload[] | null = [];

    const unsubscribe = activityBus.subscribe(workspaceId, (event) => {
        if (held) held.push(event);
        else channel.send("activity", event);
    });
    const stop = () => {
        isOpen = false;
        unsubscribe();
    };

    async function checkAccess(): Promise<void> {
        const role = await getWorkspaceRoleForUser(userId, workspaceId);
        if (role || !isOpen) return;
        stop();
        channel.send("revoked", { workspaceId });
    }

    async function start(): Promise<void> {
        await checkAccess();
        if (!isOpen) return;
        const events = await getActivityEventsForUser(userId, workspaceId);
        if (!isOpen) return;
        channel.send("catch-up", { events });
        const waiting = held ?? [];
        held = null;
        for (const event of waiting) channel.send("activity", event);
    }

    start().catch((error: unknown) => {
        // The client connects again and asks for everything again.
        reportError("[activity] feed failed", error, { workspaceId });
        if (isOpen) channel.close();
    });

    return {
        stop,
        recheck: () => {
            // A failed check is not a revocation; the next one tries again.
            checkAccess().catch(() => undefined);
        },
    };
}
