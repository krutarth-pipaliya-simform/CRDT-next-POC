import { OUTBOX_STORE } from "./constants";
import { withPwaStore } from "./pwa-db";

type Handler = (() => void) | null;

function fakeRequest(error: Error | null = null) {
    return {
        error,
        result: undefined as unknown,
        onsuccess: null as Handler,
        onerror: null as Handler,
    };
}

function installIndexedDb(open: () => unknown) {
    Object.defineProperty(globalThis, "indexedDB", {
        value: { open },
        configurable: true,
    });
}

/** `open` fails, with or without an error on the request. */
function failOpen(error: Error | null) {
    installIndexedDb(() => {
        const request = fakeRequest(error);
        queueMicrotask(() => request.onerror?.());
        return request;
    });
}

/**
 * A write fails the way browsers report it: the `error` event bubbles to the
 * transaction while `transaction.error` is still null, and the error is there
 * by the time of the `abort` event.
 */
function failTransaction(error: Error | null) {
    const close = jest.fn();
    const transaction = {
        error: null as Error | null,
        oncomplete: null as Handler,
        onerror: null as Handler,
        onabort: null as Handler,
        objectStore: () => ({ clear: () => fakeRequest(error) }),
    };
    installIndexedDb(() => {
        const request = fakeRequest();
        request.result = {
            close,
            transaction: () => {
                queueMicrotask(() => {
                    transaction.onerror?.();
                    transaction.error = error;
                    transaction.onabort?.();
                });
                return transaction;
            },
        };
        queueMicrotask(() => request.onsuccess?.());
        return request;
    });
    return close;
}

const clearOutbox = () =>
    withPwaStore(OUTBOX_STORE, "readwrite", (store) => store.clear());

afterEach(() => {
    Reflect.deleteProperty(globalThis, "indexedDB");
});

describe("withPwaStore failures", () => {
    it("rejects with the browser's own error when the database cannot open", async () => {
        const error = new DOMException("newer version", "VersionError");
        failOpen(error);
        await expect(clearOutbox()).rejects.toBe(error);
    });

    it("rejects with an Error when opening fails without one", async () => {
        failOpen(null);
        await expect(clearOutbox()).rejects.toThrow("could not be opened");
    });

    it("rejects with the error that aborted the transaction, and closes", async () => {
        const error = new DOMException("disk full", "QuotaExceededError");
        const close = failTransaction(error);
        await expect(clearOutbox()).rejects.toBe(error);
        expect(close).toHaveBeenCalledTimes(1);
    });

    it("rejects with an Error when the transaction aborts without one", async () => {
        failTransaction(null);
        await expect(clearOutbox()).rejects.toThrow("was aborted");
    });
});
