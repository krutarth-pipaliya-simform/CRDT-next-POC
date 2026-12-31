import { Prisma } from "@prisma/client";

import { auth } from "@/features/auth/lib/auth";
import { db } from "@/lib/db";

import { queryUnread, toUnreadCounts } from "../lib/unread-counts";
import {
    NOTIFICATION_BELL_LIMIT,
    type NotificationItem,
    type UnreadCounts,
} from "../types";

import "server-only";

const NOTIFICATION_SELECT = {
    id: true,
    type: true,
    title: true,
    body: true,
    href: true,
    workspaceId: true,
    readAt: true,
    createdAt: true,
    actor: {
        select: {
            id: true,
            name: true,
            image: true,
        },
    },
} as const;

export interface NotificationInbox extends UnreadCounts {
    notifications: NotificationItem[];
}

/**
 * Returns the signed-in user's most recent notifications across every workspace,
 * together with their unread counts. Scoped to the caller by construction —
 * `recipientId` is always the session user, never a client-supplied value.
 */
export async function getNotifications(
    limit: number = NOTIFICATION_BELL_LIMIT,
): Promise<NotificationInbox> {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
        return { notifications: [], unreadCount: 0, unreadByWorkspace: {} };
    }

    return getNotificationsForUser(userId, limit);
}

/**
 * The same read without a session lookup, for the notification stream, which
 * runs after its response has started. `userId` must come from `auth()`.
 *
 * Both reads see one snapshot: the bell takes the rows it knows were read off
 * the count, which is only right if the list and the count agree.
 */
export async function getNotificationsForUser(
    userId: string,
    limit: number = NOTIFICATION_BELL_LIMIT,
): Promise<NotificationInbox> {
    const [notifications, unread] = await db.$transaction(
        [
            db.notification.findMany({
                where: { recipientId: userId },
                select: NOTIFICATION_SELECT,
                // `id` breaks ties, so the cut at `limit` is stable between reads.
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: limit,
            }),
            queryUnread(userId),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return { notifications, ...toUnreadCounts(unread) };
}

export { NOTIFICATION_SELECT };
