import { subscribeActivityFeed } from "@/features/activity/lib/activity-feed";
import { auth } from "@/features/auth/lib/auth";
import { toInboxSnapshot } from "@/features/notification/lib/serialize";
import { getNotificationsForUser } from "@/features/notification/queries/get-notifications";
import type { NotificationPayload } from "@/features/notification/types";
import { subscribeBoardFeed } from "@/features/task/lib/board-feed";
import { notificationBus } from "@/lib/notification-bus";
import { createSseResponse, type SseFeed } from "@/lib/sse-stream";
import { liveQuerySchema } from "@/schemas/live";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Long-lived stream: opt out of the platform's default invocation ceiling where
// supported. Keep it above `SSE_MAX_AGE_MS`, so the stream ends itself first.
export const maxDuration = 300;

/**
 * Everything live a page needs, over one Server-Sent Events connection:
 * browsers allow six per site over HTTP/1.1, all tabs together, so a page
 * must not open one per feature (see `src/lib/live-stream.ts`).
 *
 * - Always: this user's notifications. The recipient is taken from the
 *   session, never from the request. The stream opens with an `inbox` frame,
 *   the bell's current list and unread counts.
 * - `?board=<workspaceId>`: that board (FR-15), see `subscribeBoardFeed`.
 * - `?activity=<workspaceId>`: that activity (FR-13), see
 *   `subscribeActivityFeed`.
 *
 * Losing access to a workspace ends its feed with a `revoked` frame, and the
 * notifications go on.
 */
export async function GET(request: Request): Promise<Response> {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
        return new Response("Unauthorized", { status: 401 });
    }

    const query = liveQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) {
        return new Response("Bad request", { status: 400 });
    }
    const { board, activity } = query.data;
    const feeds: SseFeed[] = [];

    return createSseResponse({
        signal: request.signal,
        sessionCheckedAt: session.checkedAt,
        ready: { userId, at: new Date().toISOString() },
        subscribe: (channel) => {
            const unsubscribe = notificationBus.subscribe(
                userId,
                (payload: NotificationPayload) =>
                    channel.send("notification", payload),
            );
            if (board) feeds.push(subscribeBoardFeed(channel, userId, board));
            if (activity) {
                feeds.push(subscribeActivityFeed(channel, userId, activity));
            }
            return () => {
                unsubscribe();
                for (const feed of feeds) feed.stop();
            };
        },
        catchUp: async (channel) => {
            // Before the read, as in `NotificationInboxProvider`.
            const asOf = new Date().toISOString();
            const inbox = await getNotificationsForUser(userId);
            channel.send("inbox", {
                ...toInboxSnapshot(inbox.notifications, asOf),
                unreadCount: inbox.unreadCount,
                unreadByWorkspace: inbox.unreadByWorkspace,
            });
        },
        onHeartbeat: () => {
            for (const feed of feeds) feed.recheck();
        },
    });
}
