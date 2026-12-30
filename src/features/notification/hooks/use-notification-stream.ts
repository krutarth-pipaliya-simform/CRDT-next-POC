"use client";

import { useEffect, useRef } from "react";

import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { useSafeRefresh } from "@/hooks/use-safe-refresh";
import { liveStream } from "@/lib/live-stream";
import {
    inboxFrameSchema,
    notificationPayloadSchema,
} from "@/schemas/notification";

import {
    useNotificationStore,
    useNotificationStoreApi,
} from "../stores/notification-store-provider";
import type { NotificationPayload } from "../types";

export interface UseNotificationStreamOptions {
    /**
     * Called once per notification newly received, newest first: one as it
     * arrives, or all that came while this page had no stream.
     */
    onNotifications?: (notifications: NotificationPayload[]) => void;
    /**
     * Refresh the page's server data when notifications arrive. The header
     * bell owns the stream, so it is the one refresher per page.
     */
    refreshOnNotification?: boolean;
    /** Someone else logged in on this browser: live updates have ended. */
    onOtherUser?: () => void;
}

/** A burst of notifications (a bulk move, a busy chat) becomes one refresh. */
const REFRESH_DEBOUNCE_MS = 750;

/**
 * Feeds the notification store from the page's live stream.
 *
 * The stream is a side effect, not state: the list, the unread count and the
 * connection status all live in the store, which the server-rendered inbox
 * seeded, so the bell is correct on first paint and stays current without
 * polling. Mount this once, in the header bell.
 *
 * Every connection opens with an `inbox` frame, which the store reconciles
 * like a server-rendered inbox: that is how notifications created while the
 * page had no stream (hidden, offline, between two pages) arrive.
 */
export function useNotificationStream({
    onNotifications,
    refreshOnNotification = true,
    onOtherUser,
}: UseNotificationStreamOptions = {}): void {
    const store = useNotificationStoreApi();
    const userId = useNotificationStore((s) => s.userId) ?? undefined;
    const { run: refreshNow, nudge: retryOwedRefresh } = useSafeRefresh();
    const refresh = useDebouncedCallback(refreshNow, REFRESH_DEBOUNCE_MS);
    const onNotificationsRef = useRef(onNotifications);
    const onOtherUserRef = useRef(onOtherUser);

    useEffect(() => {
        onNotificationsRef.current = onNotifications;
        onOtherUserRef.current = onOtherUser;
    }, [onNotifications, onOtherUser]);

    useEffect(() => {
        const { receive, setStatus, reconcileFromServer } = store.getState();
        const compareWithStore = () => {
            const known = store.getState().notifications;
            const ids = new Set(known.map((item) => item.id));
            // The list is newest first. An older row can surface when others
            // are deleted, which does not make it news.
            const newest = known[0]?.createdAt ?? "";
            return {
                unknown: (item: NotificationPayload) => !ids.has(item.id),
                news: (item: NotificationPayload) =>
                    !ids.has(item.id) &&
                    item.readAt === null &&
                    item.createdAt >= newest,
            };
        };

        return liveStream.subscribe({
            userId,
            onOtherUser: () => {
                // A refresh would render this page for the new person.
                refresh.cancel();
                onOtherUserRef.current?.();
            },
            on: {
                notification: (data) => {
                    const payload = notificationPayloadSchema.parse(data);
                    // A duplicate frame is ignored, and so is its toast.
                    const { unknown } = compareWithStore();
                    receive(payload);
                    if (!unknown(payload)) return;

                    onNotificationsRef.current?.([payload]);
                    // Pull fresh server data for whatever it refers to
                    if (refreshOnNotification) refresh.schedule();
                },
                inbox: (data) => {
                    const { unreadCount, unreadByWorkspace, ...snapshot } =
                        inboxFrameSchema.parse(data);
                    const { unknown, news } = compareWithStore();
                    const missed = snapshot.notifications.filter(unknown);
                    const toShow = missed.filter(news);
                    reconcileFromServer(snapshot, {
                        unreadCount,
                        unreadByWorkspace,
                    });

                    if (toShow.length > 0) onNotificationsRef.current?.(toShow);
                    if (missed.length > 0 && refreshOnNotification) {
                        refresh.schedule();
                    } else {
                        retryOwedRefresh();
                    }
                },
            },
            onStatus: (status) =>
                setStatus(status === "periodic" ? "live" : status),
        });
    }, [refresh, refreshOnNotification, retryOwedRefresh, store, userId]);
}
