import { BlobServiceRateLimited, del, get, list, put } from "@vercel/blob";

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

/**
 * How long clearing one folder may take. A person waits for it, and Vercel ends
 * a request after 300 s; deleting a workspace clears two folders.
 */
const FOLDER_BUDGET_MS = 60_000;

export function isBlobConfigured(): boolean {
    return Boolean(env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN);
}

/**
 * With a store id the SDK signs in with Vercel's short-lived token by itself.
 * Without one the token is passed, or the SDK would look for a Vercel login on
 * the machine first.
 */
function requestOptions(timeoutMs = TIMEOUT_MS) {
    return {
        ...(env.BLOB_STORE_ID ? {} : { token: env.BLOB_READ_WRITE_TOKEN }),
        abortSignal: AbortSignal.timeout(timeoutMs),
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

/**
 * Makes one request of a longer job. When the store asks us to slow down, waits
 * as long as it says and tries again, unless that would pass the deadline.
 */
async function requestBefore<T>(
    deadline: number,
    request: (options: ReturnType<typeof requestOptions>) => Promise<T>,
): Promise<T> {
    for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error("Out of time");
        try {
            return await request(requestOptions(Math.min(left, TIMEOUT_MS)));
        } catch (error) {
            if (!(error instanceof BlobServiceRateLimited)) throw error;
            const wait = Math.max(error.retryAfter || 0, 1) * 1000;
            if (Date.now() + wait >= deadline) throw error;
            await new Promise((resolve) => setTimeout(resolve, wait));
        }
    }
}

/** Deletes what it can; throws with the number of files left, if any. */
export async function deleteBlobFolder(folder: string): Promise<void> {
    // The slash keeps `chat/w1` from matching `chat/w10`.
    const prefix = `${folder}/`;
    const deadline = Date.now() + FOLDER_BUDGET_MS;
    const names: string[] = [];
    let cursor: string | undefined;
    do {
        const page = await requestBefore(deadline, (options) =>
            list({ prefix, cursor, ...options }),
        );
        names.push(...page.blobs.map((blob) => blob.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    let remaining = 0;
    let cause: unknown;
    for (let start = 0; start < names.length; start += DELETE_BATCH) {
        const batch = names.slice(start, start + DELETE_BATCH);
        try {
            await requestBefore(deadline, (options) => del(batch, options));
        } catch (error) {
            remaining += batch.length;
            cause ??= error;
        }
    }
    if (remaining > 0) {
        throw new Error(
            `${remaining} of ${names.length} files under ${prefix} were not deleted`,
            { cause },
        );
    }
}
