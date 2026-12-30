"use server";

import { auth } from "@/features/auth/lib/auth";
import { withMembersLock } from "@/features/workspace/lib/members-lock";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { reportError } from "@/lib/report-error";
import { createInvitationSchema } from "@/schemas/workspace";

const FORBIDDEN_ERROR = "Forbidden: Only admins can invite members";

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
            return { error: FORBIDDEN_ERROR };
        }

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours expiry (FR-8)

        // Checked again under the lock: removing or demoting this admin at
        // the same moment revokes the links it can see, and one made just
        // after that would let them back in.
        const createdById = session.user.id;
        const invitation = await withMembersLock(workspaceId, async (tx) => {
            const caller = await tx.workspaceMember.findFirst({
                where: { workspaceId, userId: createdById, role: "ADMIN" },
                select: { id: true },
            });
            if (!caller) return null;

            return tx.workspaceInvitation.create({
                data: {
                    workspaceId,
                    createdById,
                    role: validated.data.role,
                    expiresAt,
                },
            });
        });
        if (!invitation) {
            return { error: FORBIDDEN_ERROR };
        }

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
