"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import {
    updateWorkspaceSchema,
    type WorkspaceVisibility,
} from "@/schemas/workspace";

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
            return fail("Forbidden: Only admins can update workspace settings");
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

        await db.workspace.update({
            where: { id: workspaceId },
            data: {
                name: validated.data.name,
                visibility: validated.data.visibility,
            },
        });

        revalidatePath(`/${workspaceId}/settings`);
        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath("/dashboard", "layout");

        return { success: true };
    } catch {
        return fail("Failed to update workspace");
    }
}
