import { devtools } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

import { reportCallFailure } from "@/lib/report-error";

import { markAllNotificationsReadAction } from "../actions/mark-all-notifications-read";
import { markNotificationReadAction } from "../actions/mark-notification-read";
import {
    ACTIVITY_FEED_LIMIT,
    type NotificationPayload,
    type UnreadCounts,
} from "../types";

export type StreamStatus = "connecting" | "live" | "offline";

/**
 * Maximum notifications the store retains. The store is shared by every
 * workspace's activity page for as long as the shell stays mounted, so it
 * holds several feeds' worth: capped at one feed, one workspace's rows would
 * push another's out, and a row shown on a page but missing here could not be
 * marked read.
 */
export const NOTIFICATION_STORE_LIMIT = ACTIVITY_FEED_LIMIT * 10;

export interface NotificationState extends UnreadCounts {
    /** Whose inbox this is: who the page was opened as. Null: signed out. */
    userId: string | null;
    /** Newest first. Seeded from the server, then fed by the SSE stream. */
    notifications: NotificationPayload[];
    status: StreamStatus;
}

export interface NotificationActions {
    /**
     * Adopt a server-rendered list: each row is added, or replaces the copy
     * held here. Rows the stream delivered since stay. `unread` is only
     * passed by whoever knows the global counts.
     */
    mergeFromServer: (
        notifications: NotificationPayload[],
        unread?: UnreadCounts,
    ) => void;
    /**
     * Adopt the server-rendered inbox as the truth for the window it covers:
     * like `mergeFromServer`, but rows inside that window the server no
     * longer has (deleted with their task, document or workspace) are dropped.
     */
    reconcileFromServer: (
        snapshot: InboxSnapshot,
        unread: UnreadCounts,
    ) => void;
    /** A notification pushed over the stream. */
    receive: (notification: NotificationPayload) => void;
    setStatus: (status: StreamStatus) => void;
    /** A failed request is undone; a mark the server refused is kept. */
    markRead: (notificationId: string) => Promise<void>;
    /** Mark everything read, or only one workspace's. */
    markAllRead: (workspaceId?: string) => Promise<void>;
}

export type NotificationStore = NotificationState & NotificationActions;

/**
 * `incoming` rows win over `base` rows with the same id; the result is newest
 * first and capped.
 */
export function mergeNotifications(
    base: NotificationPayload[],
    incoming: NotificationPayload[],
    limit: number = NOTIFICATION_STORE_LIMIT,
): NotificationPayload[] {
    const byId = new Map<string, NotificationPayload>();
    for (const item of base) byId.set(item.id, item);
    for (const item of incoming) byId.set(item.id, item);
    return [...byId.values()]
        .sort((a, b) =>
            a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
        )
        .slice(0, limit);
}

/**
 * Rows this close to the read are never dropped: their timestamp may predate
 * a commit the read did not see. A row really deleted that recently goes at
 * the next render.
 */
export const RECONCILE_MARGIN_MS = 5_000;

/** The bell's server-rendered inbox and the window it is complete for. */
export interface InboxSnapshot {
    notifications: NotificationPayload[];
    /** When the server started reading; anything newer may postdate it. */
    asOf: string;
    /** True when the inbox held fewer rows than its limit: nothing older exists. */
    complete: boolean;
}

/**
 * The server's inbox wins for the window it covers. A held row the snapshot
 * lacks is dropped when it is older than `asOf` less a margin (so it had
 * committed when the server read: `createdAt` is stamped before the insert)
 * and falls strictly inside the snapshot's range: newer than its oldest row
 * (a row tied with it may simply have been cut by the limit), or anywhere when
 * the snapshot is complete. Newer rows came over the stream after the read and
 * stay; older ones lie beyond the bell's window (another workspace's activity
 * history) and stay too.
 */
export function reconcileNotifications(
    current: NotificationPayload[],
    snapshot: InboxSnapshot,
    limit: number = NOTIFICATION_STORE_LIMIT,
): NotificationPayload[] {
    const onServer = new Set(snapshot.notifications.map((item) => item.id));
    const oldest = snapshot.notifications.reduce<string | null>(
        (min, item) =>
            min === null || item.createdAt < min ? item.createdAt : min,
        null,
    );
    const settled = Date.parse(snapshot.asOf) - RECONCILE_MARGIN_MS;
    const covered = (item: NotificationPayload) =>
        Date.parse(item.createdAt) < settled &&
        (snapshot.complete ||
            (oldest !== null &&
                Date.parse(item.createdAt) > Date.parse(oldest)));

    const kept = current.filter(
        (item) => onServer.has(item.id) || !covered(item),
    );
    return mergeNotifications(kept, snapshot.notifications, limit);
}

/** Adds to one workspace's count and to the total, neither below zero. */
function addUnread(
    { unreadCount, unreadByWorkspace }: UnreadCounts,
    workspaceId: string,
    change: number,
): UnreadCounts {
    const here = unreadByWorkspace[workspaceId] ?? 0;
    return {
        unreadCount: Math.max(0, unreadCount + change),
        unreadByWorkspace: {
            ...unreadByWorkspace,
            [workspaceId]: Math.max(0, here + change),
        },
    };
}

type SetInbox = (
    update: (state: NotificationState) => Partial<NotificationState>,
    replace: false | undefined,
    name: string,
) => void;

/** Returns `counts` with what went from `before` to `lowered` added back. */
function addBack(
    counts: UnreadCounts,
    before: UnreadCounts,
    lowered: UnreadCounts,
): UnreadCounts {
    const unreadByWorkspace = { ...counts.unreadByWorkspace };
    for (const [id, count] of Object.entries(before.unreadByWorkspace)) {
        unreadByWorkspace[id] =
            (unreadByWorkspace[id] ?? 0) +
            count -
            (lowered.unreadByWorkspace[id] ?? 0);
    }
    return {
        unreadCount:
            counts.unreadCount + before.unreadCount - lowered.unreadCount,
        unreadByWorkspace,
    };
}

export interface NotificationSeed extends UnreadCounts {
    userId: string | null;
    notifications: NotificationPayload[];
}

/**
 * One notification store per signed-in shell, created from the server-rendered
 * inbox (see `NotificationStoreProvider`). Never a module singleton: on the
 * server that would share one user's inbox with the next request.
 *
 * The status is seeded to a constant, not derived from the EventSource, so the
 * hydrating render matches the server.
 */
export function createNotificationStore(seed: NotificationSeed) {
    // When each row was marked read here, once the server agreed. A list read
    // just before that can still arrive after it (a refresh or an `inbox`
    // frame on its way) and must not turn the row unread again. A mark the
    // server refused is not here, so the server's copy then wins.
    const confirmedReads = new Map<string, string>();

    // Counts the server's totals adopted so far. They replace the optimistic
    // ones, so a failed mark older than them must not correct them.
    let totalsAdopted = 0;

    const keepConfirmedReads = (rows: NotificationPayload[]) => {
        const outdated: NotificationPayload[] = [];
        const notifications = rows.map((item) => {
            const readAt = confirmedReads.get(item.id);
            if (item.readAt !== null || !readAt) return item;
            outdated.push(item);
            return { ...item, readAt };
        });
        return { notifications, outdated };
    };

    /** A server-rendered list and its counts, less the reads they missed. */
    const adopt = (rows: NotificationPayload[], unread?: UnreadCounts) => {
        const { notifications, outdated } = keepConfirmedReads(rows);
        if (!unread) return { notifications, unread };
        totalsAdopted += 1;
        return {
            notifications,
            unread: outdated.reduce<UnreadCounts>(
                (counts, item) => addUnread(counts, item.workspaceId, -1),
                unread,
            ),
        };
    };

    /**
     * Shows rows as read, with the counts that go with it, before the server
     * has answered.
     */
    const markOptimistically = (
        set: SetInbox,
        before: NotificationState,
        name: string,
        readAt: string,
        inScope: (item: NotificationPayload) => boolean,
        lower: (counts: UnreadCounts) => UnreadCounts,
    ) => {
        const totalsBefore = totalsAdopted;
        const marked = new Set<NotificationPayload>();
        const notifications = before.notifications.map((item) => {
            if (item.readAt !== null || !inScope(item)) return item;
            const read = { ...item, readAt };
            marked.add(read);
            return read;
        });
        const lowered = lower(before);
        set(() => ({ notifications, ...lowered }), undefined, name);

        return {
            confirm: (unread: UnreadCounts) => {
                // Rows already shown as read too: that mark may yet fail.
                for (const item of before.notifications) {
                    if (inScope(item)) confirmedReads.set(item.id, readAt);
                }
                totalsAdopted += 1;
                set(
                    (s) => ({
                        // Again: an older list may have come between
                        notifications: keepConfirmedReads(s.notifications)
                            .notifications,
                        ...unread,
                    }),
                    undefined,
                    `${name}/server`,
                );
            },
            /**
             * Takes back only what this call did. A row the server sent
             * since is another object and stays, and so do counts it sent.
             */
            undo: () => {
                set(
                    (s) => ({
                        notifications: s.notifications.map((item) =>
                            marked.has(item) && !confirmedReads.has(item.id)
                                ? { ...item, readAt: null }
                                : item,
                        ),
                        ...(totalsBefore === totalsAdopted
                            ? addBack(s, before, lowered)
                            : {}),
                    }),
                    undefined,
                    `${name}/undo`,
                );
            },
        };
    };

    return createStore<NotificationStore>()(
        devtools(
            (set, get) => ({
                userId: seed.userId,
                notifications: mergeNotifications([], seed.notifications),
                unreadCount: seed.unreadCount,
                unreadByWorkspace: seed.unreadByWorkspace,
                status: "connecting",

                mergeFromServer: (rows, unread) => {
                    const fresh = adopt(rows, unread);
                    set(
                        (s) => ({
                            notifications: mergeNotifications(
                                s.notifications,
                                fresh.notifications,
                            ),
                            ...fresh.unread,
                        }),
                        undefined,
                        "mergeFromServer",
                    );
                },

                reconcileFromServer: (snapshot, unread) => {
                    const fresh = adopt(snapshot.notifications, unread);
                    set(
                        (s) => ({
                            notifications: reconcileNotifications(
                                s.notifications,
                                {
                                    ...snapshot,
                                    notifications: fresh.notifications,
                                },
                            ),
                            ...fresh.unread,
                        }),
                        undefined,
                        "reconcileFromServer",
                    );
                },

                receive: (notification) =>
                    set(
                        (s) => {
                            if (
                                s.notifications.some(
                                    (item) => item.id === notification.id,
                                )
                            ) {
                                return s;
                            }
                            return {
                                notifications: mergeNotifications(
                                    s.notifications,
                                    [notification],
                                ),
                                ...(notification.readAt
                                    ? {}
                                    : addUnread(
                                          s,
                                          notification.workspaceId,
                                          1,
                                      )),
                            };
                        },
                        undefined,
                        "receive",
                    ),

                setStatus: (status) => set({ status }, undefined, "setStatus"),

                markRead: async (notificationId) => {
                    const target = get().notifications.find(
                        (item) => item.id === notificationId,
                    );
                    if (target && target.readAt !== null) return;

                    const readAt = new Date().toISOString();
                    const mark = markOptimistically(
                        set,
                        get(),
                        "markRead",
                        readAt,
                        (item) => item.id === notificationId,
                        // A row the store does not hold may already be read,
                        // so only the server's answer may lower the counts.
                        (counts) =>
                            target
                                ? addUnread(counts, target.workspaceId, -1)
                                : counts,
                    );

                    try {
                        const result = await markNotificationReadAction({
                            notificationId,
                            userId: get().userId,
                        });
                        if (result.success) {
                            // Also when the store does not hold the row (yet).
                            confirmedReads.set(notificationId, readAt);
                            mark.confirm(result.data);
                        } else if (result.code === "failed") mark.undo();
                    } catch (error) {
                        reportCallFailure(
                            "[notification] mark read call failed",
                            error,
                        );
                        mark.undo();
                    }
                },

                markAllRead: async (workspaceId) => {
                    const mark = markOptimistically(
                        set,
                        get(),
                        "markAllRead",
                        new Date().toISOString(),
                        (item) =>
                            workspaceId === undefined ||
                            item.workspaceId === workspaceId,
                        // A workspace-scoped clear leaves other workspaces'
                        // unread intact.
                        (counts) =>
                            workspaceId === undefined
                                ? { unreadCount: 0, unreadByWorkspace: {} }
                                : addUnread(
                                      counts,
                                      workspaceId,
                                      -(
                                          counts.unreadByWorkspace[
                                              workspaceId
                                          ] ?? 0
                                      ),
                                  ),
                    );

                    try {
                        const result = await markAllNotificationsReadAction({
                            userId: get().userId,
                            ...(workspaceId ? { workspaceId } : {}),
                        });
                        if (result.success) mark.confirm(result.data);
                        else if (result.code === "failed") mark.undo();
                    } catch (error) {
                        reportCallFailure(
                            "[notification] mark all read call failed",
                            error,
                        );
                        mark.undo();
                    }
                },
            }),
            {
                name: "notification-store",
                enabled: process.env.NODE_ENV === "development",
            },
        ),
    );
}

export type NotificationStoreApi = ReturnType<typeof createNotificationStore>;
