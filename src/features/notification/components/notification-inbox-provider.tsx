import type { ReactNode } from "react";

import { toNotificationPayload } from "../lib/serialize";
import { getNotifications } from "../queries/get-notifications";
import { NOTIFICATION_BELL_LIMIT } from "../types";
import { NotificationStoreProvider } from "../stores/notification-store-provider";

export interface NotificationInboxProviderProps {
    children: ReactNode;
}

/**
 * Seeds the inbox store from the caller's notifications. Every layout that
 * renders `SiteHeader` must sit inside this: for a signed-in user the header
 * renders the bell, which reads the store and throws without a provider.
 * Signed out, the inbox is empty and the header shows no bell.
 */
export async function NotificationInboxProvider({
    children,
}: NotificationInboxProviderProps) {
    // Taken before the read: a row created while it runs is newer than this,
    // so the client keeps it even though this inbox may lack it.
    const asOf = new Date().toISOString();
    const inbox = await getNotifications(NOTIFICATION_BELL_LIMIT);

    return (
        <NotificationStoreProvider
            initialNotifications={inbox.notifications.map(
                toNotificationPayload,
            )}
            initialUnreadCount={inbox.unreadCount}
            inboxAsOf={asOf}
            inboxComplete={inbox.notifications.length < NOTIFICATION_BELL_LIMIT}
        >
            {children}
        </NotificationStoreProvider>
    );
}
