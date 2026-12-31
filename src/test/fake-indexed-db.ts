/**
 * A tiny in-memory IndexedDB: the calls the PWA database makes (`open` with
 * an upgrade, one-store transactions, get / getAll / put / delete) with
 * asynchronous requests and structured-cloned values. Not a general fake.
 */
interface FakeRequest {
    result: unknown;
    error: unknown;
    onsuccess: (() => void) | null;
    onerror: (() => void) | null;
    onupgradeneeded: (() => void) | null;
}

interface StoreData {
    keyPath: string;
    rows: Map<unknown, Record<string, unknown>>;
}

function makeRequest(): FakeRequest {
    return {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
    };
}

export function createFakeIndexedDb() {
    const databases = new Map<string, Map<string, StoreData>>();
    let openFailure: { error: Error | null } | null = null;
    let requestFailure: { error: Error | null } | null = null;

    function openTransaction(stores: Map<string, StoreData>, name: string) {
        const data = stores.get(name);
        if (!data) throw new Error(`No store "${name}"`);
        const queue: (() => void)[] = [];
        const transaction = {
            error: null as Error | null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: () => store,
        };

        // Requests run in order; the transaction completes when none is left.
        const drain = () => {
            const next = queue.shift();
            if (!next) {
                transaction.oncomplete?.();
                return;
            }
            if (requestFailure) {
                // As browsers do it: the request's `error` event reaches the
                // transaction before `transaction.error` is set.
                transaction.onerror?.();
                transaction.error = requestFailure.error;
                transaction.onabort?.();
                return;
            }
            next();
            queueMicrotask(drain);
        };
        const enqueue = (work: () => unknown) => {
            const request = makeRequest();
            queue.push(() => {
                request.result = work();
                request.onsuccess?.();
            });
            return request;
        };
        const store = {
            get: (key: unknown) =>
                enqueue(() => structuredClone(data.rows.get(key))),
            getAll: () =>
                enqueue(() => structuredClone([...data.rows.values()])),
            put: (row: Record<string, unknown>) => {
                const copy = structuredClone(row);
                return enqueue(() => {
                    data.rows.set(copy[data.keyPath], copy);
                });
            },
            delete: (key: unknown) =>
                enqueue(() => {
                    data.rows.delete(key);
                }),
        };
        queueMicrotask(drain);
        return transaction;
    }

    return {
        /** Make every later `open` fail, as in some private windows. */
        failOpen(
            error: Error | null = new Error("IndexedDB is not available"),
        ): void {
            openFailure = { error };
        },
        /** Make every later request fail, which aborts its transaction. */
        failRequests(error: Error | null): void {
            requestFailure = { error };
        },
        open(name: string) {
            const request = makeRequest();
            queueMicrotask(() => {
                if (openFailure) {
                    request.error = openFailure.error;
                    request.onerror?.();
                    return;
                }
                const isNew = !databases.has(name);
                const stores = databases.get(name) ?? new Map();
                databases.set(name, stores);
                request.result = {
                    createObjectStore(
                        storeName: string,
                        options: { keyPath: string },
                    ) {
                        stores.set(storeName, {
                            keyPath: options.keyPath,
                            rows: new Map(),
                        });
                    },
                    transaction: (storeName: string) =>
                        openTransaction(stores, storeName),
                    close: () => undefined,
                };
                if (isNew) request.onupgradeneeded?.();
                request.onsuccess?.();
            });
            return request;
        },
        /** Rows of a store, for assertions. */
        rows(name: string, storeName: string): Record<string, unknown>[] {
            return [...(databases.get(name)?.get(storeName)?.rows ?? [])].map(
                ([, row]) => row,
            );
        },
        /** Put a row in directly; the database must have been opened. */
        seed(
            name: string,
            storeName: string,
            row: Record<string, unknown>,
        ): void {
            const store = databases.get(name)?.get(storeName);
            if (!store) throw new Error(`No store "${storeName}" yet`);
            store.rows.set(row[store.keyPath], row);
        },
    };
}

export type FakeIndexedDb = ReturnType<typeof createFakeIndexedDb>;
