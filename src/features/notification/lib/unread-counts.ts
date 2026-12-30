import { db } from "@/lib/db";

import type { UnreadCounts } from "../types";

import "server-only";

/**
 * Reads a person's unread notifications per workspace. Returned unawaited, so
 * it can join a transaction; pass the result to `toUnreadCounts`.
 */
export function queryUnread(recipientId: string) {
    return db.notification.groupBy({
        by: ["workspaceId"],
        where: { recipientId, readAt: null },
        orderBy: { workspaceId: "asc" },
        _count: { _all: true },
    });
}

export function toUnreadCounts(
    groups: { workspaceId: string; _count: { _all: number } }[],
): UnreadCounts {
    return {
        unreadCount: groups.reduce((sum, group) => sum + group._count._all, 0),
        unreadByWorkspace: Object.fromEntries(
            groups.map((group) => [group.workspaceId, group._count._all]),
        ),
    };
}
