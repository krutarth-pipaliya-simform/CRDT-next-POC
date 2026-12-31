import type { ReactNode } from "react";

import { auth } from "@/features/auth/lib/auth";

import { toInboxSnapshot } from "../lib/serialize";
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
    const session = await auth();
    const inbox = await getNotifications(NOTIFICATION_BELL_LIMIT);
    const snapshot = toInboxSnapshot(inbox.notifications, asOf);

    return (
        <NotificationStoreProvider
            userId={session?.user?.id ?? null}
            initialNotifications={snapshot.notifications}
            initialUnreadCount={inbox.unreadCount}
            initialUnreadByWorkspace={inbox.unreadByWorkspace}
            inboxAsOf={snapshot.asOf}
            inboxComplete={snapshot.complete}
        >
            {children}
        </NotificationStoreProvider>
    );
}
