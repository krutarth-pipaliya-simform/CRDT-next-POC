"use server";

import { randomUUID } from "crypto";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { sniffAttachment } from "@/features/chat/lib/sniff-attachment";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { deleteUpload, saveUpload } from "@/lib/upload-storage";

import {
    findPictureProblem,
    PICTURE_EXTENSIONS,
    PICTURE_NOT_AN_IMAGE,
} from "../lib/picture-rules";

export type UploadProfilePictureResult =
    | {
          success: true;
          data: { message: string; imageUrl: string };
          error?: never;
          code?: never;
      }
    | {
          success: false;
          error: string;
          code: string;
          data?: never;
      };

export type RemoveProfilePictureResult =
    | {
          success: true;
          data: { message: string };
          error?: never;
          code?: never;
      }
    | {
          success: false;
          error: string;
          code: string;
          data?: never;
      };

export async function uploadProfilePicture(
    prevState: unknown,
    formData: FormData,
): Promise<UploadProfilePictureResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized", code: "UNAUTHORIZED" };
    }

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
        return { success: false, error: "No file provided", code: "NO_FILE" };
    }

    const problem = findPictureProblem(file);
    if (problem) {
        return { success: false, ...problem };
    }

    try {
        // The browser takes the type from the file name, so any file renamed
        // to .png claims to be one. Only the bytes say what it is, and they
        // also pick the stored extension: a JPEG named .png is still a JPEG.
        const buffer = Buffer.from(await file.arrayBuffer());
        const extension = Object.values(PICTURE_EXTENSIONS).find((signature) =>
            sniffAttachment(buffer, signature),
        );
        if (!extension) {
            return {
                success: false,
                error: PICTURE_NOT_AN_IMAGE,
                code: "INVALID_CONTENT",
            };
        }

        // Fetch current user to get old image URL
        const user = await db.user.findUnique({
            where: { id: session.user.id },
            select: { image: true },
        });
        const oldImageUrl = user?.image || null;

        // Anyone with the address can open the picture, so the name must not
        // be guessable, or give away the user's id.
        const filename = `${randomUUID()}.${extension}`;

        // Upload the new profile picture
        const imageUrl = await saveUpload(["profiles", filename], buffer);

        // Update the user's profile to reference the new image
        await db.user.update({
            where: { id: session.user.id },
            data: { image: imageUrl },
        });

        // Verify that the upload completed successfully (implied if we reach here without throwing)
        // Delete the old image from storage
        await deleteUpload(oldImageUrl);

        revalidatePath("/profile");
        return {
            success: true,
            data: { message: "Profile picture updated successfully", imageUrl },
        };
    } catch (error) {
        reportError("Upload profile picture error:", error);
        return {
            success: false,
            error: "Failed to upload image",
            code: "INTERNAL_ERROR",
        };
    }
}

export async function removeProfilePicture(): Promise<RemoveProfilePictureResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized", code: "UNAUTHORIZED" };
    }

    try {
        const user = await db.user.findUnique({
            where: { id: session.user.id },
            select: { image: true },
        });
        const oldImageUrl = user?.image || null;

        await db.user.update({
            where: { id: session.user.id },
            data: { image: null },
        });

        // Delete the old image from storage
        await deleteUpload(oldImageUrl);

        revalidatePath("/profile");
        return {
            success: true,
            data: { message: "Profile picture removed successfully" },
        };
    } catch (error) {
        reportError("Remove profile picture error:", error);
        return {
            success: false,
            error: "Failed to remove image",
            code: "INTERNAL_ERROR",
        };
    }
}
