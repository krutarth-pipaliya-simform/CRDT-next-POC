"use server";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import { signCollabTicket } from "@/lib/collab-token";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

import { collabTargetSchema } from "../schemas";

export type GetCollabTicketResult =
    { success: true; data: CollabTicket } | { success: false; error: string };

/**
 * Signs a ticket to join one room on the collaboration server, after the same
 * role check as the page that opens it. Pages call it while rendering; the
 * browser calls it again before the ticket expires.
 *
 * Admins and members may write. Guests, including signed-in visitors of a
 * public workspace, get read-only tickets: the collaboration server drops any
 * document update they send. The presence room holds no document at all, so
 * its tickets are read-only for everyone: only awareness gets through.
 */
export async function getCollabTicketAction(
    input: unknown,
): Promise<GetCollabTicketResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Log in to collaborate." };
    }

    const validated = collabTargetSchema.safeParse(input);
    if (!validated.success) {
        return { success: false, error: "Invalid collaboration room." };
    }
    const target = validated.data;

    const role = await getWorkspaceRole(target.workspaceId);
    if (!role) {
        return { success: false, error: "You cannot open this workspace." };
    }

    let room: string;
    if (target.kind === "document") {
        const document = await db.document.findFirst({
            where: { id: target.documentId, workspaceId: target.workspaceId },
            select: { id: true },
        });
        if (!document) {
            return { success: false, error: "Document not found." };
        }
        room = collabRooms.document(target.workspaceId, target.documentId);
    } else if (target.kind === "chat") {
        room = collabRooms.chat(target.workspaceId);
    } else {
        room = collabRooms.presence(target.workspaceId);
    }

    const canWrite =
        target.kind !== "presence" && (role === "ADMIN" || role === "MEMBER");

    try {
        return {
            success: true,
            data: signCollabTicket({
                room,
                userId: session.user.id,
                access: canWrite ? "read-write" : "read-only",
            }),
        };
    } catch (error) {
        // Only a missing COLLAB_SECRET in production gets here.
        reportError("Collab ticket error:", error, {
            workspaceId: target.workspaceId,
        });
        return {
            success: false,
            error: "Live collaboration is not configured.",
        };
    }
}
