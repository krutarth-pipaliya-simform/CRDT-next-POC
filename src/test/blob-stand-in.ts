import { createServer, type IncomingMessage } from "http";

/**
 * A local stand-in for the parts of Vercel Blob the app uses, so the real SDK
 * runs in tests without an account. It speaks the wire format of
 * `@vercel/blob` 3 and refuses what a private store refuses: a wrong token,
 * public access, and overwriting that was not asked for.
 */
const STORE_ID = "teststore";
export const BLOB_STAND_IN_TOKEN = `vercel_blob_rw_${STORE_ID}_secret`;
export const BLOB_STAND_IN_HOST = `${STORE_ID}.private.blob.vercel-storage.com`;

/** Small, so that a short test already needs a second page. */
const PAGE_SIZE = 2;

async function readBody(request: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

export async function startBlobStandIn(port = 0) {
    const files = new Map<string, Buffer>();
    const requests: string[] = [];
    let isDown = false;
    let losesNextAnswer = false;
    let rateLimits: (number | null)[] = [];

    const describe = (pathname: string) => ({
        url: `https://${BLOB_STAND_IN_HOST}/${pathname}`,
        downloadUrl: `https://${BLOB_STAND_IN_HOST}/${pathname}?download=1`,
        pathname,
        size: files.get(pathname)?.byteLength ?? 0,
        uploadedAt: new Date().toISOString(),
        etag: '"1"',
    });

    const server = createServer(async (request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        requests.push(`${request.method} ${url.pathname}${url.search}`);
        const json = (status: number, body: unknown) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(body));
        };
        const refuse = (status: number, code: string) =>
            json(status, { error: { code, message: code } });

        const body = await readBody(request);
        // A code the SDK gives up on at once, not one it retries.
        if (isDown) return refuse(403, "store_suspended");
        if (request.headers.authorization !== `Bearer ${BLOB_STAND_IN_TOKEN}`) {
            return refuse(403, "forbidden");
        }

        if (url.pathname.startsWith("/files/")) {
            const file = files.get(url.pathname.slice("/files/".length));
            if (!file) return refuse(404, "not_found");
            response.writeHead(200, { "content-length": file.byteLength });
            return response.end(file);
        }
        if (request.method === "PUT") {
            const pathname = url.searchParams.get("pathname") ?? "";
            if (
                request.headers["x-vercel-blob-access"] !== "private" ||
                (files.has(pathname) &&
                    request.headers["x-allow-overwrite"] !== "1")
            ) {
                return refuse(400, "bad_request");
            }
            files.set(pathname, body);
            if (losesNextAnswer) {
                losesNextAnswer = false;
                return response.destroy();
            }
            return json(200, describe(pathname));
        }
        if (request.method === "POST" && url.pathname === "/api/delete") {
            const retryAfter = rateLimits.shift() ?? null;
            if (retryAfter !== null) {
                response.setHeader("retry-after", String(retryAfter));
                return refuse(429, "rate_limited");
            }
            const { urls }: { urls: string[] } = JSON.parse(body.toString());
            for (const pathname of urls) files.delete(pathname);
            return json(200, null);
        }
        const prefix = url.searchParams.get("prefix") ?? "";
        const after = url.searchParams.get("cursor") ?? "";
        const found = [...files.keys()]
            .filter((name) => name.startsWith(prefix) && name > after)
            // The same order as `name > after`, which localeCompare is not.
            .sort((a, b) => (a < b ? -1 : 1));
        const page = found.slice(0, PAGE_SIZE);
        json(200, {
            blobs: page.map(describe),
            hasMore: found.length > page.length,
            cursor: page.at(-1),
        });
    });

    await new Promise<void>((resolve) =>
        server.listen(port, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("The Blob stand-in has no port");
    }
    const origin = `http://127.0.0.1:${address.port}`;

    return {
        /** For `VERCEL_BLOB_API_URL`. */
        apiUrl: `${origin}/api`,
        /** Where reads of `https://<store>.private.blob…/` must be sent. */
        filesUrl: `${origin}/files`,
        files,
        requests,
        setDown: (down: boolean) => {
            isDown = down;
        },
        /** The next file is stored, but the connection drops before the answer. */
        loseNextAnswer: () => {
            losesNextAnswer = true;
        },
        /** For each coming delete request: seconds to wait, or `null` to obey. */
        limitDeletes: (...seconds: (number | null)[]) => {
            rateLimits = seconds;
        },
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}
