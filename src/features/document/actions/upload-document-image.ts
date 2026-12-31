"use server";

import { randomUUID } from "crypto";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { sniffAttachment } from "@/features/chat/lib/sniff-attachment";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { toMegabytes, UploadsNotConfiguredError } from "@/lib/upload-rules";
import { deleteUpload, saveUpload } from "@/lib/upload-storage";
import type { ChatAttachmentSignature } from "@/schemas/chat";
import { DOCUMENT_IMAGE_MAX_BYTES } from "@/schemas/document";

import { signUploadReceipt } from "../lib/upload-receipt";

/**
 * The stored extension comes from this table, never from the uploaded file's
 * name, and the bytes must match the signature. An SVG is only checked to be
 * text; `/api/uploads` serves it sandboxed, so a script in it cannot run.
 */
const ALLOWED_TYPES: Record<
    string,
    { extension: string; signature: ChatAttachmentSignature }
> = {
    "image/jpeg": { extension: "jpg", signature: "jpeg" },
    "image/png": { extension: "png", signature: "png" },
    "image/webp": { extension: "webp", signature: "webp" },
    "image/gif": { extension: "gif", signature: "gif" },
    "image/svg+xml": { extension: "svg", signature: "text" },
};

export type UploadDocumentImageResult =
    | {
          success: true;
          /** `receipt` lets the uploader discard it again for a while. */
          data: { url: string; receipt: string };
      }
    | { success: false; error: string };

export async function uploadDocumentImageAction(
    formData: FormData,
): Promise<UploadDocumentImageResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }
    // Who opened the page; someone else may have logged in since.
    if (formData.get("userId") !== session.user.id) {
        return {
            success: false,
            error: "Not uploaded: someone else is logged in on this browser now.",
        };
    }

    const workspaceId = formData.get("workspaceId");
    if (typeof workspaceId !== "string" || !workspaceId) {
        return { success: false, error: "Workspace ID is required" };
    }

    const role = await getWorkspaceRole(workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to upload files in this workspace",
        };
    }

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
        return { success: false, error: "No file provided" };
    }

    const allowed = Object.hasOwn(ALLOWED_TYPES, file.type)
        ? ALLOWED_TYPES[file.type]
        : undefined;
    if (!allowed) {
        return {
            success: false,
            error: "Invalid file type. Only JPG, PNG, WebP, GIF, and SVG are supported.",
        };
    }

    if (file.size > DOCUMENT_IMAGE_MAX_BYTES) {
        return {
            success: false,
            error: `File size exceeds ${toMegabytes(DOCUMENT_IMAGE_MAX_BYTES)}MB limit`,
        };
    }

    try {
        const buffer = Buffer.from(await file.arrayBuffer());
        if (!sniffAttachment(buffer, allowed.signature)) {
            return {
                success: false,
                error: "The file's contents do not match its image type.",
            };
        }

        // Anyone with the address can open the image, signed in or not, so the
        // name must not be guessable.
        const filename = `doc-${randomUUID()}.${allowed.extension}`;

        // In the workspace's own folder, which `deleteWorkspaceAction` removes.
        const url = await saveUpload(
            ["documents", workspaceId, filename],
            buffer,
        );
        const workspace = await db.workspace.findUnique({
            where: { id: workspaceId },
            select: { id: true },
        });
        if (!workspace) {
            // Deleted meanwhile, and its folder with it: nothing else would
            // ever remove this file.
            await deleteUpload(url);
            return { success: false, error: "This workspace no longer exists" };
        }

        return {
            success: true,
            data: { url, receipt: signUploadReceipt(url, session.user.id) },
        };
    } catch (error) {
        if (error instanceof UploadsNotConfiguredError) {
            return { success: false, error: error.message };
        }
        reportError("[Upload Document Image] Error:", error);
        return {
            success: false,
            error: "Failed to upload image to server",
        };
    }
}
