"use server";

import { randomUUID } from "crypto";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { sniffAttachment } from "@/features/chat/lib/sniff-attachment";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { UploadsNotConfiguredError } from "@/lib/upload-rules";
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

const PICTURE_CHANGED = {
    success: false,
    error: "Your picture was changed at the same time. Try again.",
    code: "CONFLICT",
} as const;

/**
 * Points the account at `next` only while it still points at `current`. Two
 * requests at once would otherwise both delete the same old file, and the
 * picture that one of them overwrote would stay public for good.
 */
async function swapPicture(
    userId: string,
    current: string | null,
    next: string | null,
): Promise<boolean> {
    const { count } = await db.user.updateMany({
        where: { id: userId, image: current },
        data: { image: next },
    });
    return count === 1;
}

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
        const oldImageUrl = user?.image ?? null;

        // Anyone with the address can open the picture, so the name must not
        // be guessable, or give away the user's id.
        const filename = `${randomUUID()}.${extension}`;

        // Upload the new profile picture
        const imageUrl = await saveUpload(["profiles", filename], buffer);

        // Update the user's profile to reference the new image
        if (!(await swapPicture(session.user.id, oldImageUrl, imageUrl))) {
            await deleteUpload(imageUrl);
            return PICTURE_CHANGED;
        }

        // Verify that the upload completed successfully (implied if we reach here without throwing)
        // Delete the old image from storage
        await deleteUpload(oldImageUrl);

        revalidatePath("/profile");
        return {
            success: true,
            data: { message: "Profile picture updated successfully", imageUrl },
        };
    } catch (error) {
        if (error instanceof UploadsNotConfiguredError) {
            return {
                success: false,
                error: error.message,
                code: "NOT_CONFIGURED",
            };
        }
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
        const oldImageUrl = user?.image ?? null;

        if (!(await swapPicture(session.user.id, oldImageUrl, null))) {
            return PICTURE_CHANGED;
        }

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
