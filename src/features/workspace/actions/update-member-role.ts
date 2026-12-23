"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { revokeInvitationsAbove } from "@/features/workspace/lib/revoke-invitations";
import {
    CONFLICT_ERROR,
    isSerializationConflict,
} from "@/features/workspace/lib/serialization-conflict";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { grantsMoreAccess, updateMemberRoleSchema } from "@/schemas/workspace";

export type UpdateMemberRoleResult =
    { success: true } | { success: false; error: string };

const OUTCOME_ERRORS = {
    forbidden: "Forbidden: Only admins can change roles",
    "not-found": "Member not found in this workspace",
    self: "You cannot change your own role. Another admin can, or transfer the workspace when you leave.",
} as const;

/**
 * Admins change another member's role (FR-4: "manage permissions").
 *
 * An admin cannot change their own role here, so a workspace always keeps the
 * admin making the change; handing the workspace over is the leave flow's
 * transfer. Demoting another admin is allowed for the same reason.
 *
 * Lowering a role also revokes the outstanding invite links that grant more
 * than the new one, or the person could take the old role back with a link.
 */
export async function updateMemberRoleAction(
    input: unknown,
): Promise<UpdateMemberRoleResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = updateMemberRoleSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }
    const { workspaceId, memberId, role } = validated.data;

    if ((await getWorkspaceRole(workspaceId)) !== "ADMIN") {
        return {
            success: false,
            error: "Forbidden: Only admins can change roles",
        };
    }

    const callerId = session.user.id;
    let changedUserId: string | null;
    try {
        // Serializable, with the caller's admin row re-read inside: two
        // admins demoting each other at once would otherwise both pass their
        // checks and leave the workspace with no admin. Postgres aborts one
        // of them instead (P2034).
        const outcome = await db.$transaction(
            async (tx) => {
                const caller = await tx.workspaceMember.findFirst({
                    where: { workspaceId, userId: callerId, role: "ADMIN" },
                    select: { id: true },
                });
                if (!caller) return "forbidden" as const;

                const member = await tx.workspaceMember.findUnique({
                    where: { id: memberId },
                    select: { workspaceId: true, userId: true, role: true },
                });
                if (!member || member.workspaceId !== workspaceId) {
                    return "not-found" as const;
                }
                if (member.userId === callerId) return "self" as const;

                if (member.role === role) return { changedUserId: null };

                if (grantsMoreAccess(member.role, role)) {
                    await revokeInvitationsAbove(tx, workspaceId, role);
                }
                await tx.workspaceMember.update({
                    where: { id: memberId },
                    data: { role },
                });
                return { changedUserId: member.userId };
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );

        if (typeof outcome === "string") {
            return { success: false, error: OUTCOME_ERRORS[outcome] };
        }
        ({ changedUserId } = outcome);
    } catch (error) {
        if (isSerializationConflict(error)) {
            return { success: false, error: CONFLICT_ERROR };
        }
        reportError("Update member role error:", error, { workspaceId });
        return { success: false, error: "Failed to change the role" };
    }

    // Their open board then shows or hides what they may do.
    if (changedUserId) boardBus.publish(workspaceId, { roleOf: changedUserId });

    revalidatePath(`/${workspaceId}`, "layout");
    revalidatePath("/dashboard", "layout");

    return { success: true };
}
