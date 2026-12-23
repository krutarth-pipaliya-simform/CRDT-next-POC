import { personLabel } from "@/lib/person-label";

import type { NotificationItem, NotificationPayload } from "../types";

/**
 * Titles stored before people had a neutral label could open with an unnamed
 * person's email address ("a@b.co joined the workspace").
 */
const LEADING_EMAIL =
    /^\S+@\S+(?= (?:joined the workspace|mentioned you in chat)$)/;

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
        title: notification.title.replace(LEADING_EMAIL, "Someone"),
        body: notification.body,
        href: notification.href,
        workspaceId: notification.workspaceId,
        readAt: notification.readAt ? notification.readAt.toISOString() : null,
        createdAt: notification.createdAt.toISOString(),
        actor: notification.actor
            ? {
                  id: notification.actor.id,
                  name: personLabel(notification.actor),
                  image: notification.actor.image,
              }
            : null,
    };
}
