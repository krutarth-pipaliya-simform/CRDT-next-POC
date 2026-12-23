import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import "server-only";

/**
 * A workspace with its documents, tasks and people, for anyone who can open
 * it. Members' email addresses are only for admins, who manage members;
 * everyone else gets `email: null`. Render people with `personLabel`.
 */
export async function getWorkspace(workspaceId: string) {
    const role = await getWorkspaceRole(workspaceId);
    if (!role) {
        return null;
    }

    const workspace = await db.workspace.findUnique({
        where: { id: workspaceId },
        include: {
            documents: {
                select: {
                    id: true,
                    title: true,
                    createdAt: true,
                    updatedAt: true,
                },
            },
            tasks: {
                select: { id: true, title: true, status: true },
            },
            members: {
                include: {
                    user: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            image: true,
                        },
                    },
                },
            },
        },
    });
    if (!workspace) return null;
    if (role === "ADMIN") return workspace;

    return {
        ...workspace,
        members: workspace.members.map((member) => ({
            ...member,
            user: { ...member.user, email: null },
        })),
    };
}
