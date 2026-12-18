"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { updateMemberRoleSchema } from "@/schemas/workspace";

export type UpdateMemberRoleResult =
    { success: true } | { success: false; error: string };

/**
 * Admins change another member's role (FR-4: "manage permissions").
 *
 * An admin cannot change their own role here, so a workspace always keeps the
 * admin making the change; handing the workspace over is the leave flow's
 * transfer. Demoting another admin is allowed for the same reason.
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

    try {
        const member = await db.workspaceMember.findUnique({
            where: { id: memberId },
            select: { workspaceId: true, userId: true, role: true },
        });
        if (!member || member.workspaceId !== workspaceId) {
            return {
                success: false,
                error: "Member not found in this workspace",
            };
        }
        if (member.userId === session.user.id) {
            return {
                success: false,
                error: "You cannot change your own role. Another admin can, or transfer the workspace when you leave.",
            };
        }

        if (member.role !== role) {
            await db.workspaceMember.update({
                where: { id: memberId },
                data: { role },
            });
        }
    } catch (error) {
        reportError("Update member role error:", error, { workspaceId });
        return { success: false, error: "Failed to change the role" };
    }

    revalidatePath(`/${workspaceId}`, "layout");
    revalidatePath("/dashboard", "layout");

    return { success: true };
}
