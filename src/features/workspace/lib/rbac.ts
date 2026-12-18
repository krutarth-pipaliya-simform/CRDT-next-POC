import { cache } from "react";
import { Role } from "@prisma/client";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { requireUserId } from "@/features/auth/lib/session";
import { db } from "@/lib/db";

/**
 * The role `userId` has in the workspace: their membership's role, GUEST for
 * a public workspace they have not joined, otherwise null. Uncached and
 * session-free, for code that runs outside a request render (an open SSE
 * stream re-checking access); pages and actions use `getWorkspaceRole`.
 */
export async function getWorkspaceRoleForUser(
    userId: string,
    workspaceId: string,
): Promise<Role | null> {
    const [member, workspace] = await Promise.all([
        db.workspaceMember.findFirst({
            where: {
                workspaceId,
                userId,
            },
        }),
        db.workspace.findUnique({
            where: { id: workspaceId },
            select: { visibility: true },
        }),
    ]);

    if (member?.role) {
        return member.role;
    }

    // If not an explicit member, check workspace visibility policy
    if (workspace?.visibility === "PUBLIC") {
        return Role.GUEST;
    }

    return null;
}

export const getWorkspaceRole = cache(async (workspaceId: string) => {
    const session = await auth();
    if (!session?.user?.id) {
        return null;
    }

    return getWorkspaceRoleForUser(session.user.id, workspaceId);
});

export async function verifyWorkspaceRole(
    workspaceId: string,
    allowedRoles: Role[],
) {
    // Signed out is not "no access": send the visitor to log in, not to the
    // access-denied page.
    await requireUserId(`/${workspaceId}`);

    const role = await getWorkspaceRole(workspaceId);

    if (!role) {
        redirect("/unauthorized");
    }

    if (!allowedRoles.includes(role)) {
        redirect(`/${workspaceId}/unauthorized`);
    }

    return role;
}
