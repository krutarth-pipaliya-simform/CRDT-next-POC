import type { Prisma } from "@prisma/client";

import { grantsMoreAccess, type WorkspaceRole } from "@/schemas/workspace";

const ROLES: readonly WorkspaceRole[] = ["ADMIN", "MEMBER", "GUEST"];

/**
 * Deletes a workspace's unused, unexpired invite links that grant more than
 * `role` (every one of them when `role` is null: the person was removed).
 * Links are not tied to a person, so without this someone an admin demoted or
 * removed could undo it by opening a link that is still outstanding.
 *
 * The rows are deleted rather than marked used or expired because neither
 * would be true: whoever opens one reads that the link no longer exists.
 *
 * Call it in the transaction that changes the membership, before that change:
 * accepting a link locks the link first and the member second, and the same
 * order here keeps the two from deadlocking.
 */
export async function revokeInvitationsAbove(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    role: WorkspaceRole | null,
): Promise<void> {
    const roles = ROLES.filter(
        (granted) => role === null || grantsMoreAccess(granted, role),
    );
    if (roles.length === 0) return;

    await tx.workspaceInvitation.deleteMany({
        where: {
            workspaceId,
            usedAt: null,
            expiresAt: { gt: new Date() },
            role: { in: roles },
        },
    });
}
