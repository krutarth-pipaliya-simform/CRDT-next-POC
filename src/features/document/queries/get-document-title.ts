import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import "server-only";

/**
 * The document's title for the browser tab, without its content. Null for
 * anyone who cannot open it, like `getWorkspaceName`.
 */
export async function getDocumentTitle(
    workspaceId: string,
    documentId: string,
): Promise<string | null> {
    if (!(await getWorkspaceRole(workspaceId))) return null;
    const document = await db.document.findFirst({
        where: { id: documentId, workspaceId },
        select: { title: true },
    });
    return document?.title ?? null;
}
