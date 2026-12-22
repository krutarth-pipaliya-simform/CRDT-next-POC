import type { InboxSnapshot } from "../stores/notification-store";
import {
    NOTIFICATION_BELL_LIMIT,
    type NotificationItem,
    type NotificationPayload,
} from "../types";

/**
 * Converts a database notification row into the JSON-safe shape shared by the SSE
 * stream and the client components, so both sources produce one identical type.
 */
export function toNotificationPayload(
    notification: NotificationItem,
): NotificationPayload {
    return {
        id: notification.id,
        type: notification.type,
        title: notification.title,
        body: notification.body,
        href: notification.href,
        workspaceId: notification.workspaceId,
        readAt: notification.readAt ? notification.readAt.toISOString() : null,
        createdAt: notification.createdAt.toISOString(),
        actor: notification.actor
            ? {
                  id: notification.actor.id,
                  name: notification.actor.name,
                  email: notification.actor.email,
                  image: notification.actor.image,
              }
            : null,
    };
}

/**
 * The bell's inbox as the store reconciles it. `asOf` is when the read began:
 * a row created while it ran is newer, so the client keeps it even though
 * this list may lack it. `rows` must have been read with the bell's limit.
 */
export function toInboxSnapshot(
    rows: NotificationItem[],
    asOf: string,
): InboxSnapshot {
    return {
        notifications: rows.map(toNotificationPayload),
        asOf,
        complete: rows.length < NOTIFICATION_BELL_LIMIT,
    };
}
