import type { Role } from "@prisma/client";

import { db } from "@/lib/db";
import { grantsMoreAccess } from "@/schemas/workspace";

import "server-only";

/**
 * True when the person is already in the workspace with at least the access an
 * invitation gives, so there is nothing left for its link to do. False for
 * someone removed or demoted since: a used link must not let them back in.
 */
export async function hasInvitedAccess(
    userId: string,
    workspaceId: string,
    invitedRole: Role,
): Promise<boolean> {
    const membership = await db.workspaceMember.findFirst({
        where: { workspaceId, userId },
        select: { role: true },
    });
    return (
        membership !== null && !grantsMoreAccess(invitedRole, membership.role)
    );
}
