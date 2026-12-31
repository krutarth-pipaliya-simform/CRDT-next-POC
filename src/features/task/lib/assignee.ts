import { db } from "@/lib/db";

/**
 * True when the membership row exists and belongs to `workspaceId`.
 *
 * `Task.assigneeId` references `WorkspaceMember.id`, and the foreign key alone
 * accepts a member of any workspace, so task actions check this before
 * writing an assignee (or notifying one).
 */
export async function isWorkspaceMember(
    memberId: string,
    workspaceId: string,
): Promise<boolean> {
    const member = await db.workspaceMember.findFirst({
        where: { id: memberId, workspaceId },
        select: { id: true },
    });
    return member !== null;
}
