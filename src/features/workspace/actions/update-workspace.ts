"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { withMembersLock } from "@/features/workspace/lib/members-lock";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { isMissingRecord } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import {
    updateWorkspaceSchema,
    type WorkspaceVisibility,
} from "@/schemas/workspace";

const FORBIDDEN_ERROR = "Forbidden: Only admins can update workspace settings";

export type UpdateWorkspaceResult =
    | { success: true }
    | {
          success: false;
          error: string;
          /** Whether the problem is the name, or the request as a whole. */
          field: "name" | null;
          /** What was chosen, so the form can keep it after React resets it. */
          values: { name: string; visibility: WorkspaceVisibility | null };
      };

export async function updateWorkspaceAction(
    workspaceId: string,
    state: unknown,
    formData: FormData,
): Promise<UpdateWorkspaceResult> {
    const rawName = formData.get("name");
    const rawVisibility = updateWorkspaceSchema.shape.visibility.safeParse(
        formData.get("visibility"),
    );
    const fail = (
        error: string,
        field: "name" | null = null,
    ): UpdateWorkspaceResult => ({
        success: false,
        error,
        field,
        values: {
            name: typeof rawName === "string" ? rawName : "",
            visibility: rawVisibility.success ? rawVisibility.data : null,
        },
    });

    try {
        const session = await auth();
        if (!session?.user?.id) {
            return fail("Unauthorized");
        }

        const role = await getWorkspaceRole(workspaceId);
        if (role !== "ADMIN") {
            return fail(FORBIDDEN_ERROR);
        }

        const data = Object.fromEntries(formData.entries());
        const validated = updateWorkspaceSchema.safeParse(data);
        if (!validated.success) {
            const issue = validated.error.issues[0];
            return fail(
                issue?.message ?? "Invalid input",
                issue?.path[0] === "name" ? "name" : null,
            );
        }

        // The caller's admin row is read again under the lock: a save
        // still on its way when they are demoted must not undo what the
        // remaining admin sets next, such as making the workspace private.
        const userId = session.user.id;
        const updated = await withMembersLock(workspaceId, async (tx) => {
            const caller = await tx.workspaceMember.findFirst({
                where: { workspaceId, userId, role: "ADMIN" },
                select: { id: true },
            });
            if (!caller) return false;

            await tx.workspace.update({
                where: { id: workspaceId },
                data: {
                    name: validated.data.name,
                    visibility: validated.data.visibility,
                },
            });
            return true;
        });
        if (!updated) {
            return fail(FORBIDDEN_ERROR);
        }

        revalidatePath(`/${workspaceId}/settings`);
        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath("/dashboard", "layout");

        return { success: true };
    } catch (error) {
        if (isMissingRecord(error)) {
            return fail("This workspace no longer exists");
        }
        reportError("[workspace] update failed", error, { workspaceId });
        return fail("Failed to update workspace");
    }
}
