import fs from "fs/promises";

import { reportError } from "@/lib/report-error";
import {
    deleteUpload,
    deleteUploadFolder,
    readUpload,
    saveUpload,
} from "@/lib/upload-storage";
import { BLOB_STAND_IN_HOST, startBlobStandIn } from "@/test/blob-stand-in";

// The real `@vercel/blob` against a local stand-in of the service: nothing of
// the SDK is mocked, only the address its reads go to.
jest.mock("fs/promises");
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/env", () => ({
    env: { BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_teststore_secret" },
}));

const realFetch = globalThis.fetch;
let store: Awaited<ReturnType<typeof startBlobStandIn>>;

beforeAll(async () => {
    store = await startBlobStandIn();
    process.env.VERCEL_BLOB_API_URL = store.apiUrl;
    globalThis.fetch = (input, init) =>
        realFetch(
            String(input).replace(
                `https://${BLOB_STAND_IN_HOST}`,
                store.filesUrl,
            ),
            init,
        );
});

afterAll(async () => {
    globalThis.fetch = realFetch;
    delete process.env.VERCEL_BLOB_API_URL;
    await store.close();
});

beforeEach(() => {
    store.files.clear();
    store.requests.length = 0;
    store.setDown(false);
    store.limitDeletes();
});

const bytes = new Uint8Array([0, 255, 13, 10, 1]);

it("keeps a file in the store, not on disk, and returns our own URL", async () => {
    const url = await saveUpload(["chat", "w1", "a.png"], bytes);

    expect(url).toBe("/api/uploads/chat/w1/a.png");
    expect([...store.files.keys()]).toEqual(["chat/w1/a.png"]);
    await expect(readUpload(["chat", "w1", "a.png"])).resolves.toEqual(
        Buffer.from(bytes),
    );
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(fs.readFile).not.toHaveBeenCalled();
});

it("stores only the part of the buffer it was given", async () => {
    await saveUpload(["profiles", "a.png"], bytes.subarray(1, 3));
    expect(store.files.get("profiles/a.png")).toEqual(Buffer.from([255, 13]));
});

it("returns null for a missing file, without reporting it", async () => {
    await expect(readUpload(["profiles", "no.png"])).resolves.toBeNull();
    expect(reportError).not.toHaveBeenCalled();
});

it("sends no request for unsafe or impossibly long names", async () => {
    await expect(readUpload(["profiles", ".."])).resolves.toBeNull();
    await expect(readUpload(["profiles", "a".repeat(256)])).resolves.toBeNull();
    await expect(saveUpload(["..", "x"], bytes)).rejects.toThrow("Unsafe");
    await deleteUpload("/api/uploads/profiles/../x");
    await deleteUpload("https://lh3.googleusercontent.com/a.png");
    await deleteUploadFolder(["chat", ".."]);
    expect(store.requests).toEqual([]);
});

it("deletes one file, and a file that is already gone", async () => {
    const url = await saveUpload(["profiles", "a.png"], bytes);
    await deleteUpload(url);
    await deleteUpload(url);
    expect(store.files.size).toBe(0);
    expect(reportError).not.toHaveBeenCalled();
});

it("deletes every page of a folder and nothing beside it", async () => {
    for (const name of ["1.png", "2.png", "3.png", "4.png", "5.png"]) {
        await saveUpload(["chat", "w1", name], bytes);
    }
    await saveUpload(["chat", "w10", "1.png"], bytes);
    await saveUpload(["documents", "w1", "1.png"], bytes);

    await deleteUploadFolder(["chat", "w1"]);

    expect([...store.files.keys()]).toEqual([
        "chat/w10/1.png",
        "documents/w1/1.png",
    ]);
});

it("keeps a file that was stored before the connection dropped", async () => {
    store.loseNextAnswer();
    await expect(saveUpload(["profiles", "a.png"], bytes)).resolves.toBe(
        "/api/uploads/profiles/a.png",
    );
    expect(store.requests).toHaveLength(2);
    expect(store.files.get("profiles/a.png")).toEqual(Buffer.from(bytes));
});

describe("a folder too big for the store's rate limit", () => {
    beforeEach(() => {
        for (let index = 0; index < 250; index++) {
            const name = String(index).padStart(3, "0");
            store.files.set(`documents/w1/${name}.png`, Buffer.from(bytes));
        }
    });

    it("is deleted after the wait the store asks for", async () => {
        store.limitDeletes(null, 1);
        await deleteUploadFolder(["documents", "w1"]);
        expect(store.files.size).toBe(0);
        expect(reportError).not.toHaveBeenCalled();
    });

    it("deletes all it can, and what is left is reported, when the wait is too long", async () => {
        store.limitDeletes(null, 3600);
        await deleteUploadFolder(["documents", "w1"]);

        expect([...store.files.keys()].at(0)).toBe("documents/w1/100.png");
        expect(store.files.size).toBe(100);
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(jest.mocked(reportError).mock.calls[0]?.[1]).toMatchObject({
            message: "100 of 250 files under documents/w1/ were not deleted",
        });
    });
});

it("fails an upload, and reports failed reads and deletes, when the store refuses", async () => {
    const url = await saveUpload(["profiles", "a.png"], bytes);
    store.setDown(true);

    await expect(saveUpload(["profiles", "b.png"], bytes)).rejects.toThrow(
        "Vercel Blob",
    );
    await expect(readUpload(["profiles", "a.png"])).resolves.toBeNull();
    await deleteUpload(url);
    await deleteUploadFolder(["profiles"]);

    expect(jest.mocked(reportError).mock.calls.map(([label]) => label)).toEqual(
        [
            "[uploads] read failed",
            "[uploads] delete failed",
            "[uploads] folder delete failed",
        ],
    );
});
