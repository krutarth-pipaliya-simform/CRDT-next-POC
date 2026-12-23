import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { safeReturnPath, workspaceIdOf } from "@/lib/return-path";
import { DEFAULT_LOGIN_REDIRECT } from "@/lib/routes";

import "server-only";

/**
 * The return path, when this user can open it, else their dashboard. This
 * only picks a page worth showing; the page still checks access itself.
 */
export async function landingPathFor(
    userId: string,
    returnTo: unknown,
): Promise<string> {
    const path = safeReturnPath(returnTo);
    if (!path) return DEFAULT_LOGIN_REDIRECT;
    const workspaceId = workspaceIdOf(path);
    if (!workspaceId) return path;

    const role = await getWorkspaceRoleForUser(userId, workspaceId);
    const isAdminPage = /^\/[^/]+\/settings(?=[/?#]|$)/.test(path);
    const canOpen = isAdminPage ? role === "ADMIN" : role !== null;
    return canOpen ? path : DEFAULT_LOGIN_REDIRECT;
}
