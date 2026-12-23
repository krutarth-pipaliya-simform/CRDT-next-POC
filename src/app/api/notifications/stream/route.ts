import { auth } from "@/features/auth/lib/auth";
import { toInboxSnapshot } from "@/features/notification/lib/serialize";
import { getNotificationsForUser } from "@/features/notification/queries/get-notifications";
import type { NotificationPayload } from "@/features/notification/types";
import { notificationBus } from "@/lib/notification-bus";
import { createSseResponse } from "@/lib/sse-stream";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Long-lived stream: opt out of the platform's default invocation ceiling where supported
export const maxDuration = 300;

/**
 * Server-Sent Events stream delivering this user's notifications in real time.
 *
 * The stream is per-user: the recipient is taken from the session, never from the
 * request, so a client cannot subscribe to somebody else's notifications.
 *
 * Every connection starts with an `inbox` frame, the bell's current list and
 * unread count, so what arrived while the client had no stream is not lost.
 */
export async function GET(request: Request): Promise<Response> {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
        return new Response("Unauthorized", { status: 401 });
    }

    return createSseResponse({
        signal: request.signal,
        ready: { userId, at: new Date().toISOString() },
        subscribe: (channel) =>
            notificationBus.subscribe(userId, (payload: NotificationPayload) =>
                channel.send("notification", payload),
            ),
        catchUp: async (channel) => {
            // Before the read, as in `NotificationInboxProvider`.
            const asOf = new Date().toISOString();
            const inbox = await getNotificationsForUser(userId);
            channel.send("inbox", {
                ...toInboxSnapshot(inbox.notifications, asOf),
                unreadCount: inbox.unreadCount,
            });
        },
    });
}
