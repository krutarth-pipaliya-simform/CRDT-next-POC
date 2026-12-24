"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { isMissingRecord } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import { deleteUploadFolder } from "@/lib/upload-storage";

export async function deleteWorkspaceAction(workspaceId: string) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "Unauthorized" };
    }

    const role = await getWorkspaceRole(workspaceId);
    if (role !== "ADMIN") {
        return { error: "Forbidden: Only admins can delete a workspace" };
    }

    try {
        await db.workspace.delete({
            where: { id: workspaceId },
        });
        // The messages are gone with the workspace; their attachments are
        // files on disk that no row points at any more.
        await deleteUploadFolder(["chat", workspaceId]);

        revalidatePath("/dashboard");
    } catch (error) {
        if (isMissingRecord(error)) {
            return { error: "This workspace no longer exists" };
        }
        reportError("[workspace] delete failed", error, { workspaceId });
        return { error: "Failed to delete workspace" };
    }

    redirect("/dashboard");
}
