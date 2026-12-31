"use client";

import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { useStore } from "zustand";

import type { NotificationPayload } from "../types";
import {
    createNotificationStore,
    type NotificationStore,
    type NotificationStoreApi,
} from "./notification-store";

const NotificationStoreContext = createContext<NotificationStoreApi | null>(
    null,
);

/** Changes only when the server sends a different list or total. */
export function notificationSignature(
    notifications: NotificationPayload[],
    unreadCount: number,
): string {
    return `${unreadCount}#${notifications
        .map((item) => `${item.id}:${item.readAt ?? ""}`)
        .join("|")}`;
}

export interface NotificationStoreProviderProps {
    /** Whose inbox the server rendered; null when signed out. */
    userId: string | null;
    initialNotifications: NotificationPayload[];
    initialUnreadCount: number;
    initialUnreadByWorkspace: Record<string, number>;
    /**
     * When the server read the inbox, and whether it held every row. With
     * these, a later server render also removes rows the server deleted;
     * without them it only adds and updates.
     */
    inboxAsOf?: string;
    inboxComplete?: boolean;
    children: ReactNode;
}

/**
 * Wraps the signed-in shell, so the header bell and a page's activity feed
 * read one store. Created once per mount from the server-rendered inbox, and
 * kept for that user (as `usePageUser`): a refresh after someone else logged
 * in on this browser brings their inbox, which is ignored.
 */
export function NotificationStoreProvider({
    userId,
    initialNotifications,
    initialUnreadCount,
    initialUnreadByWorkspace,
    inboxAsOf,
    inboxComplete = false,
    children,
}: NotificationStoreProviderProps) {
    const [store] = useState(() =>
        createNotificationStore({
            userId,
            notifications: initialNotifications,
            unreadCount: initialUnreadCount,
            unreadByWorkspace: initialUnreadByWorkspace,
        }),
    );
    const seededRef = useRef(
        notificationSignature(initialNotifications, initialUnreadCount),
    );

    // Re-seed only when the server actually sends something different, so a
    // plain re-render never clobbers notifications marked read optimistically.
    useEffect(() => {
        const owner = store.getState().userId;
        if (owner === null) store.setState({ userId });
        else if (owner !== userId) return;

        const signature = notificationSignature(
            initialNotifications,
            initialUnreadCount,
        );
        if (signature === seededRef.current) return;
        seededRef.current = signature;
        const unread = {
            unreadCount: initialUnreadCount,
            unreadByWorkspace: initialUnreadByWorkspace,
        };
        if (inboxAsOf) {
            store.getState().reconcileFromServer(
                {
                    notifications: initialNotifications,
                    asOf: inboxAsOf,
                    complete: inboxComplete,
                },
                unread,
            );
            return;
        }
        store.getState().mergeFromServer(initialNotifications, unread);
    }, [
        inboxAsOf,
        inboxComplete,
        initialNotifications,
        initialUnreadByWorkspace,
        initialUnreadCount,
        store,
        userId,
    ]);

    return (
        <NotificationStoreContext.Provider value={store}>
            {children}
        </NotificationStoreContext.Provider>
    );
}

export function useNotificationStoreApi(): NotificationStoreApi {
    const store = useContext(NotificationStoreContext);
    if (!store) {
        throw new Error(
            "useNotificationStore must be used within NotificationStoreProvider",
        );
    }
    return store;
}

/** Subscribe to a slice of the inbox; re-renders only when it changes. */
export function useNotificationStore<T>(
    selector: (state: NotificationStore) => T,
): T {
    return useStore(useNotificationStoreApi(), selector);
}
