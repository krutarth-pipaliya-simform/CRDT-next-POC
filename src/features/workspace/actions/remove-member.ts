"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import {
    announceDeparture,
    deleteMembership,
} from "@/features/workspace/lib/delete-membership";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { revokeInvitationsAbove } from "@/features/workspace/lib/revoke-invitations";
import {
    CONFLICT_ERROR,
    isSerializationConflict,
} from "@/features/workspace/lib/serialization-conflict";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

export async function removeMemberAction(
    workspaceId: string,
    targetMemberId: string,
) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return { error: "Unauthorized" };
        }

        const callerRole = await getWorkspaceRole(workspaceId);
        if (callerRole !== "ADMIN") {
            return { error: "Forbidden: Only admins can remove members" };
        }

        // Serializable with the caller's admin row re-read inside, like
        // updateMemberRoleAction: an admin removing another admin while that
        // admin demotes them must not leave the workspace without one.
        const callerId = session.user.id;
        let removedUserId = "";
        let unassigned: string[] = [];
        const outcome = await db.$transaction(
            async (tx) => {
                const caller = await tx.workspaceMember.findFirst({
                    where: { workspaceId, userId: callerId, role: "ADMIN" },
                    select: { id: true },
                });
                if (!caller) return "forbidden" as const;

                const member = await tx.workspaceMember.findUnique({
                    where: { id: targetMemberId },
                });
                if (!member || member.workspaceId !== workspaceId) {
                    return "not-found" as const;
                }
                // Prevent admin from removing themselves
                if (member.userId === callerId) return "self" as const;

                // Any outstanding link would let them straight back in.
                await revokeInvitationsAbove(tx, workspaceId, null);
                removedUserId = member.userId;
                unassigned = await deleteMembership(tx, targetMemberId);
                return "ok" as const;
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );

        if (outcome === "forbidden") {
            return { error: "Forbidden: Only admins can remove members" };
        }
        if (outcome === "not-found") {
            return { error: "Member not found in this workspace" };
        }
        if (outcome === "self") {
            return {
                error: "Cannot remove yourself. Transfer admin role or delete workspace instead.",
            };
        }

        announceDeparture(workspaceId, removedUserId, unassigned);
        revalidatePath(`/${workspaceId}/settings/members`);
        revalidatePath(`/${workspaceId}/settings`);
        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath("/dashboard", "layout");

        return { success: true };
    } catch (error) {
        if (isSerializationConflict(error)) {
            return { error: CONFLICT_ERROR };
        }
        reportError("[workspace] remove member failed", error, {
            workspaceId,
        });
        return { error: "Failed to remove member" };
    }
}
