import { webcrypto } from "node:crypto";

import { z } from "zod";

import { createUuid } from "./create-uuid";

const original = globalThis.crypto;

function useCrypto(value: unknown): void {
    Object.defineProperty(globalThis, "crypto", { value, configurable: true });
}

afterEach(() => useCrypto(original));

it("makes different valid v4 UUIDs without crypto.randomUUID", () => {
    useCrypto({
        getRandomValues: (bytes: Uint8Array) =>
            webcrypto.getRandomValues(bytes),
    });
    const ids = Array.from({ length: 50 }, createUuid);
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) {
        expect(z.uuidv4().safeParse(id).success).toBe(true);
    }
});

it.each([0x00, 0xff])("sets the version bits over %i bytes", (byte) => {
    useCrypto({ getRandomValues: (bytes: Uint8Array) => bytes.fill(byte) });
    expect(createUuid()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
});
