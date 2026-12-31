import { cache } from "react";

import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import "server-only";

/**
 * The workspace's name for the browser tab, or null for anyone who cannot open
 * it: metadata is rendered beside the page, not after its access check.
 */
export const getWorkspaceName = cache(
    async (workspaceId: string): Promise<string | null> => {
        if (!(await getWorkspaceRole(workspaceId))) return null;
        const workspace = await db.workspace.findUnique({
            where: { id: workspaceId },
            select: { name: true },
        });
        return workspace?.name ?? null;
    },
);
