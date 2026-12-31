import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import {
    chatMessageSelect,
    toChatBroadcast,
    type ChatMessageRow,
} from "../lib/message-select";
import {
    CHAT_BROADCAST_LIMIT,
    CHAT_HISTORY_LIMIT,
    type ChatMessage,
} from "../types";

import "server-only";

const toStoredMessage = (row: ChatMessageRow): ChatMessage => ({
    ...toChatBroadcast(row),
    deliveryState: "sent",
});

/**
 * Returns the most recent workspace messages in chronological order: the
 * latest page of history, or everything from `since` on, up to what a live
 * room holds.
 *
 * Enforces membership independently of the calling page so chat history can never
 * leak to a caller who lost access.
 */
export async function getWorkspaceMessages(
    workspaceId: string,
    since?: string,
): Promise<ChatMessage[]> {
    const role = await getWorkspaceRole(workspaceId);
    if (!role) {
        return [];
    }

    const rows = await db.message.findMany({
        where: {
            workspaceId,
            ...(since ? { createdAt: { gte: since } } : {}),
        },
        select: chatMessageSelect,
        orderBy: { createdAt: "desc" },
        take: since ? CHAT_BROADCAST_LIMIT : CHAT_HISTORY_LIMIT,
    });

    // Queried newest-first so the LIMIT keeps the latest window, then reversed for display
    return rows.reverse().map(toStoredMessage);
}

/** Those of `ids` that are messages of this workspace. Guards itself as above. */
export async function getWorkspaceMessagesById(
    workspaceId: string,
    ids: string[],
): Promise<ChatMessage[]> {
    if (ids.length === 0 || !(await getWorkspaceRole(workspaceId))) return [];

    const rows = await db.message.findMany({
        where: { workspaceId, id: { in: ids } },
        select: chatMessageSelect,
    });
    return rows.map(toStoredMessage);
}
