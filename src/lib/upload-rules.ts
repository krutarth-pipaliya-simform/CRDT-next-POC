/**
 * What the hosting allows for uploads. Browser and server share this module,
 * so it holds no storage code; that is in `upload-storage.ts`.
 */
const MEGABYTE = 1024 * 1024;

/**
 * Vercel refuses a request over 4.5 MB before any of our code runs, and an
 * upload is one Server Action request. 4 MB leaves room for the other fields.
 */
const VERCEL_UPLOAD_MAX_BYTES = 4 * MEGABYTE;

/** Built for Vercel, where the disk is read-only (`env` in `next.config.ts`). */
export function isVercelBuild(): boolean {
    return process.env.BUILT_FOR_VERCEL === "1";
}

/** The largest file that can reach the server, given what a feature allows. */
export function capUploadSize(bytes: number): number {
    return isVercelBuild() ? Math.min(bytes, VERCEL_UPLOAD_MAX_BYTES) : bytes;
}

/** Whole megabytes, for "up to 5 MB" texts. */
export function toMegabytes(bytes: number): number {
    return bytes / MEGABYTE;
}

/**
 * This server has nowhere to keep files. The message is written for the person
 * uploading: actions show it as it is, and do not report it as a failure.
 */
export class UploadsNotConfiguredError extends Error {
    constructor() {
        super(
            "File uploads are not set up on this server yet. Ask whoever runs it to connect file storage.",
        );
        this.name = "UploadsNotConfiguredError";
    }
}
