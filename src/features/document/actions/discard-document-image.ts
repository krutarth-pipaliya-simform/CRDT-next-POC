"use server";

import { auth } from "@/features/auth/lib/auth";
import { deleteUpload } from "@/lib/upload-storage";
import { discardDocumentImageSchema } from "@/schemas/document";

import { isUploadReceipt } from "../lib/upload-receipt";

/**
 * Deletes an image whose dialog was closed while it was uploading, so it is in
 * no document. The receipt allows it, not the role: only the uploader has one,
 * and a member removed in between may still take their own file back.
 */
export async function discardDocumentImageAction(
    input: unknown,
): Promise<{ success: boolean }> {
    const session = await auth();
    if (!session?.user?.id) return { success: false };

    const validated = discardDocumentImageSchema.safeParse(input);
    if (!validated.success) return { success: false };

    const { url, receipt } = validated.data;
    if (!isUploadReceipt(receipt, url, session.user.id)) {
        return { success: false };
    }

    await deleteUpload(url);
    return { success: true };
}
