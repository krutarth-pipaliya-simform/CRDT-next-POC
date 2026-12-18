import type { ReactNode } from "react";

import { toNotificationPayload } from "../lib/serialize";
import { getNotifications } from "../queries/get-notifications";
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
    const inbox = await getNotifications();

    return (
        <NotificationStoreProvider
            initialNotifications={inbox.notifications.map(
                toNotificationPayload,
            )}
            initialUnreadCount={inbox.unreadCount}
        >
            {children}
        </NotificationStoreProvider>
    );
}
