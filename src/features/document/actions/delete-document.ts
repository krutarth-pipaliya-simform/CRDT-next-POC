"use server";

import { revalidatePath } from "next/cache";

import { forgetActivity } from "@/features/activity/lib/record-activity";
import { auth } from "@/features/auth/lib/auth";
import { forgetNotifications } from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { isMissingRecord } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import { deleteDocumentSchema } from "@/schemas/document";

export type DeleteDocumentResult =
    { success: true; data: { id: string } } | { success: false; error: string };

export async function deleteDocumentAction(
    input: unknown,
): Promise<DeleteDocumentResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = deleteDocumentSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const { id, workspaceId } = validated.data;

    const role = await getWorkspaceRole(workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to delete documents in this workspace",
        };
    }

    try {
        await db.$transaction([
            db.document.delete({ where: { id, workspaceId } }),
            forgetActivity(workspaceId, id),
            forgetNotifications(workspaceId, id),
        ]);

        revalidatePath(`/${workspaceId}/documents`);
        return { success: true, data: { id } };
    } catch (error) {
        if (isMissingRecord(error)) {
            return { success: false, error: "Document not found" };
        }
        reportError("[document] delete failed", error, {
            workspaceId,
            extra: { documentId: id },
        });
        return { success: false, error: "Failed to delete document" };
    }
}
