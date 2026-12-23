"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { useRetrier } from "@/hooks/use-retrier";
import { canReachServer } from "@/lib/can-reach-server";
import { liveStream } from "@/lib/live-stream";
import {
    inboxFrameSchema,
    notificationPayloadSchema,
} from "@/schemas/notification";

import { useNotificationStoreApi } from "../stores/notification-store-provider";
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
}: UseNotificationStreamOptions = {}): void {
    const store = useNotificationStoreApi();
    const router = useRouter();
    // A refresh whose fetch fails makes Next fall back to a full navigation,
    // which replaces the page (and anything typed) with the browser's offline
    // page. So it runs only once the server has answered a probe; until then
    // it stays owed and is retried.
    const { run: refreshNow, nudge: retryOwedRefresh } = useRetrier(
        async () => {
            if (!(await canReachServer())) return false;
            router.refresh();
            return true;
        },
    );
    const refresh = useDebouncedCallback(refreshNow, REFRESH_DEBOUNCE_MS);
    const onNotificationsRef = useRef(onNotifications);

    useEffect(() => {
        onNotificationsRef.current = onNotifications;
    }, [onNotifications]);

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
                    const { unreadCount, ...snapshot } =
                        inboxFrameSchema.parse(data);
                    const { unknown, news } = compareWithStore();
                    const missed = snapshot.notifications.filter(unknown);
                    const toShow = missed.filter(news);
                    reconcileFromServer(snapshot, unreadCount);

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
    }, [refresh, refreshOnNotification, retryOwedRefresh, store]);
}
