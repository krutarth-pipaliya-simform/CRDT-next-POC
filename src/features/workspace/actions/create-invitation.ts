"use server";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { createInvitationSchema } from "@/schemas/workspace";

/**
 * A single-use, 24-hour invite link. `role` is what whoever accepts it joins
 * as: Member (the default) or Guest.
 */
export async function createInvitationAction(
    workspaceId: string,
    role: unknown = "MEMBER",
) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return { error: "Unauthorized" };
        }

        const validated = createInvitationSchema.safeParse({
            workspaceId,
            role,
        });
        if (!validated.success) {
            return { error: "Invites can grant Member or Guest" };
        }

        const callerRole = await getWorkspaceRole(workspaceId);
        if (callerRole !== "ADMIN") {
            return { error: "Forbidden: Only admins can invite members" };
        }

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours expiry (FR-8)

        const invitation = await db.workspaceInvitation.create({
            data: {
                workspaceId,
                createdById: session.user.id,
                role: validated.data.role,
                expiresAt,
            },
        });

        return {
            success: true,
            data: {
                token: invitation.token,
                role: invitation.role,
            },
        };
    } catch (error) {
        reportError("[workspace] invitation failed", error, { workspaceId });
        return { error: "Failed to create invitation" };
    }
}
