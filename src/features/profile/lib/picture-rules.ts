import { capUploadSize, toMegabytes } from "@/lib/upload-rules";

/** Allowed picture types, each with the extension it is stored under. */
export const PICTURE_EXTENSIONS = {
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
} as const;

export const PICTURE_MAX_BYTES = capUploadSize(5 * 1024 * 1024);

export const PICTURE_NOT_AN_IMAGE =
    "This file is not a valid JPEG, PNG or WebP image. Choose another one.";

export interface PictureProblem {
    error: string;
    code: "INVALID_TYPE" | "FILE_TOO_LARGE";
}

/**
 * What is wrong with a chosen picture, before its bytes are read. The form
 * runs this too: a file above the Server Action body limit never reaches the
 * action, so only the browser can explain the refusal.
 */
export function findPictureProblem(
    file: Pick<File, "type" | "size">,
): PictureProblem | null {
    if (!Object.hasOwn(PICTURE_EXTENSIONS, file.type)) {
        return {
            error: "Invalid file type. Only JPEG, PNG, and WebP are allowed.",
            code: "INVALID_TYPE",
        };
    }
    if (file.size > PICTURE_MAX_BYTES) {
        return {
            error: `This image is too large. The limit is ${toMegabytes(PICTURE_MAX_BYTES)} MB.`,
            code: "FILE_TOO_LARGE",
        };
    }
    return null;
}
