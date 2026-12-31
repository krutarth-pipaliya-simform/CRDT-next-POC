import { put } from "@vercel/blob";

import { isBlobConfigured, saveBlob } from "@/lib/blob-uploads";
import { env } from "@/lib/env";

jest.mock("@vercel/blob", () => ({ put: jest.fn() }));
jest.mock("@/lib/env", () => ({ env: {} }));

afterEach(() => {
    delete env.BLOB_STORE_ID;
    delete env.BLOB_READ_WRITE_TOKEN;
});

it("is off until a store or a token is set", () => {
    expect(isBlobConfigured()).toBe(false);
    env.BLOB_STORE_ID = "store_1";
    expect(isBlobConfigured()).toBe(true);
});

it("leaves signing in to the SDK when a store is connected", async () => {
    env.BLOB_STORE_ID = "store_1";
    env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_1_x";
    await saveBlob("a.png", new Uint8Array([1]));
    expect(jest.mocked(put).mock.calls[0]?.[2]).not.toHaveProperty("token");
});

it("passes the token when there is no store id, privately and with a time limit", async () => {
    env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_1_x";
    await saveBlob("a.png", new Uint8Array([1]));
    expect(jest.mocked(put).mock.calls[0]?.[2]).toEqual({
        access: "private",
        allowOverwrite: true,
        token: "vercel_blob_rw_1_x",
        abortSignal: expect.any(AbortSignal),
    });
});
