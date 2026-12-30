"use server";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { refreshMessagesSchema } from "@/schemas/chat";

import {
    getWorkspaceMessages,
    getWorkspaceMessagesById,
} from "../queries/get-workspace-messages";
import type { ChatMessage } from "../types";

export interface RefreshedMessages {
    /** Everything from `since` on, up to the newest `CHAT_BROADCAST_LIMIT`. */
    recent: ChatMessage[];
    /** Those of `unconfirmedIds` that are really stored. */
    confirmed: ChatMessage[];
}

/**
 * What the database holds of the messages an open chat shows, for a client
 * that may have missed some. Null when the caller may not read them (any
 * more): an empty list would say that every message was deleted.
 */
export async function refreshMessagesAction(
    input: unknown,
): Promise<RefreshedMessages | null> {
    const session = await auth();
    const validated = refreshMessagesSchema.safeParse(input);
    if (!session?.user?.id || !validated.success) return null;

    const { workspaceId, userId, since, unconfirmedIds } = validated.data;
    if (userId !== session.user.id) return null;
    if (!(await getWorkspaceRole(workspaceId))) return null;

    const [recent, confirmed] = await Promise.all([
        getWorkspaceMessages(workspaceId, since),
        getWorkspaceMessagesById(workspaceId, unconfirmedIds),
    ]);
    return { recent, confirmed };
}
