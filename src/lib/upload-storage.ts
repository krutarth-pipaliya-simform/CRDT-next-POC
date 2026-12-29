import fs from "fs/promises";
import path from "path";

import { reportError } from "@/lib/report-error";

import "server-only";

/**
 * Local upload storage shared by every feature that keeps user files:
 * profile pictures, document images and chat attachments. Bytes live under
 * `storage/uploads/<folder>/…` and are served by `/api/uploads/[...path]`,
 * which is the only reader. Keep every write and delete going through here so
 * the URL format and the folder layout cannot drift apart.
 */
export const UPLOAD_URL_PREFIX = "/api/uploads/";

const UPLOAD_ROOT = path.join(process.cwd(), "storage", "uploads");

/** A path segment that is safe to join: no separators, no "." or "..". */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Resolves URL segments to a file inside the upload root, or `null` when a
 * segment could climb out of it.
 */
export function resolveUploadPath(segments: string[]): string | null {
    if (segments.length === 0) return null;
    if (!segments.every((segment) => SAFE_SEGMENT.test(segment))) return null;

    const resolved = path.join(UPLOAD_ROOT, ...segments);
    return resolved.startsWith(UPLOAD_ROOT + path.sep) ? resolved : null;
}

/**
 * Whether there is simply no file at that path. Nothing can be stored under a
 * name that is too long, and anyone can ask for one, or for a folder.
 */
function isMissingFile(error: unknown): boolean {
    return (
        error instanceof Error &&
        "code" in error &&
        (error.code === "ENOENT" ||
            error.code === "ENOTDIR" ||
            error.code === "EISDIR" ||
            error.code === "ENAMETOOLONG")
    );
}

/** Writes a file and returns the URL it is served from. */
export async function saveUpload(
    segments: string[],
    data: Uint8Array,
): Promise<string> {
    const filePath = resolveUploadPath(segments);
    if (!filePath) {
        throw new Error(`Unsafe upload path: ${segments.join("/")}`);
    }

    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, data);

    return `${UPLOAD_URL_PREFIX}${segments.join("/")}`;
}

/** Reads a stored file, or `null` when it does not exist or cannot be read. */
export async function readUpload(segments: string[]): Promise<Buffer | null> {
    const filePath = resolveUploadPath(segments);
    if (!filePath) return null;

    try {
        // The path is only known at runtime. Without the comment Turbopack
        // traces the whole project into the standalone output.
        return await fs.readFile(/* turbopackIgnore: true */ filePath);
    } catch (error) {
        if (!isMissingFile(error)) {
            // One event for a broken disk, not one per image on a page.
            reportError("[uploads] read failed", error, {
                throttleKey: "uploads-read",
            });
        }
        return null;
    }
}

/**
 * Deletes a stored file by its URL. External URLs (OAuth avatars) and missing
 * files are ignored; a failure is reported, never thrown.
 */
export async function deleteUpload(url: string | null): Promise<void> {
    if (!url || !url.startsWith(UPLOAD_URL_PREFIX)) return;

    const filePath = resolveUploadPath(
        url.slice(UPLOAD_URL_PREFIX.length).split("/"),
    );
    if (!filePath) return;

    try {
        await fs.unlink(filePath);
    } catch (error) {
        if (isMissingFile(error)) return;
        reportError("[uploads] delete failed", error);
    }
}

/**
 * Deletes a whole upload folder, such as one workspace's chat files. Unsafe
 * or missing folders are ignored; a failure is reported, never thrown.
 */
export async function deleteUploadFolder(segments: string[]): Promise<void> {
    const folderPath = resolveUploadPath(segments);
    if (!folderPath) return;

    try {
        await fs.rm(folderPath, { recursive: true, force: true });
    } catch (error) {
        reportError("[uploads] folder delete failed", error);
    }
}
