import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";

import "server-only";

/**
 * The people a task can be assigned to. Anyone who can open the workspace gets
 * this list, visitors of a public workspace included, so it carries no email
 * addresses.
 */
export async function getWorkspaceMembers(workspaceId: string) {
    const role = await getWorkspaceRole(workspaceId);
    if (!role) {
        return [];
    }

    const members = await db.workspaceMember.findMany({
        where: { workspaceId },
        select: {
            id: true,
            role: true,
            user: { select: { id: true, name: true, image: true } },
        },
        orderBy: {
            role: "asc",
        },
    });
    return members.map((member) => ({
        ...member,
        user: { ...member.user, name: personLabel(member.user) },
    }));
}
