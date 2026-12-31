import { del, get, list, put } from "@vercel/blob";

import { env } from "@/lib/env";

import "server-only";

/**
 * Uploads in a private Vercel Blob store, under the same names as on disk.
 * Only `upload-storage.ts` may call this. A blob's own address needs the
 * store's credentials, and is never returned from here.
 */

/** The SDK retries an outage for minutes; nobody waits that long for a file. */
const TIMEOUT_MS = 20_000;

/** Most names one delete request carries. */
const DELETE_BATCH = 100;

export function isBlobConfigured(): boolean {
    return Boolean(env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN);
}

/**
 * With a store id the SDK signs in with Vercel's short-lived token by itself.
 * Without one the token is passed, or the SDK would look for a Vercel login on
 * the machine first.
 */
function requestOptions() {
    return {
        ...(env.BLOB_STORE_ID ? {} : { token: env.BLOB_READ_WRITE_TOKEN }),
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    };
}

export async function saveBlob(name: string, data: Uint8Array): Promise<void> {
    await put(
        name,
        Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        // "private" is refused by a public store, so a wrong store cannot
        // publish anything.
        // The SDK sends it again when the answer was lost, and must then not be
        // refused for its own file. Every name holds a random UUID, so no other
        // file can be overwritten.
        { access: "private", allowOverwrite: true, ...requestOptions() },
    );
}

/** The file, or `null` when there is none under that name. */
export async function readBlob(name: string): Promise<Buffer | null> {
    const blob = await get(name, { access: "private", ...requestOptions() });
    if (!blob?.stream) return null;
    return Buffer.from(await new Response(blob.stream).arrayBuffer());
}

/** Deleting a file that is already gone succeeds. */
export async function deleteBlob(name: string): Promise<void> {
    await del(name, requestOptions());
}

export async function deleteBlobFolder(folder: string): Promise<void> {
    // The slash keeps `chat/w1` from matching `chat/w10`.
    const prefix = `${folder}/`;
    const names: string[] = [];
    let cursor: string | undefined;
    do {
        const page = await list({ prefix, cursor, ...requestOptions() });
        names.push(...page.blobs.map((blob) => blob.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    for (let start = 0; start < names.length; start += DELETE_BATCH) {
        await del(names.slice(start, start + DELETE_BATCH), requestOptions());
    }
}
