import { auth } from "@/features/auth/lib/auth";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";

import "server-only";

export async function getWorkspacesForUser(providedUserId?: string) {
    let userId = providedUserId;
    if (!userId) {
        const session = await auth();
        userId = session?.user?.id;
    }
    if (!userId) return [];

    const workspaces = await db.workspace.findMany({
        where: {
            members: { some: { userId } },
        },
        include: {
            members: {
                select: {
                    role: true,
                    userId: true,
                    // Names and photos so a workspace card can show who is in it
                    // rather than only how many people are.
                    user: { select: { name: true, image: true } },
                },
            },
            _count: { select: { members: true } },
        },
        orderBy: { createdAt: "asc" },
    });
    return workspaces.map((workspace) => ({
        ...workspace,
        members: workspace.members.map((member) => ({
            ...member,
            user: {
                ...member.user,
                name: personLabel({
                    id: member.userId,
                    name: member.user.name,
                }),
            },
        })),
    }));
}
