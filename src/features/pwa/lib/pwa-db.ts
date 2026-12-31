import {
    META_STORE,
    OUTBOX_STORE,
    PWA_DB_NAME,
    PWA_DB_VERSION,
} from "./constants";

/** Same schema as `openDb` in `public/sw.js`; change both together. */
function openPwaDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(PWA_DB_NAME, PWA_DB_VERSION);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(OUTBOX_STORE, { keyPath: "key" });
            request.result.createObjectStore(META_STORE, { keyPath: "name" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
            reject(
                request.error ??
                    new Error("The offline database could not be opened."),
            );
    });
}

/**
 * Runs one transaction on one store and resolves with the request's result
 * once the transaction has committed. The connection is closed each time, so
 * it never blocks the service worker from upgrading the database.
 */
export async function withPwaStore<T>(
    storeName: string,
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
    const database = await openPwaDb();
    try {
        return await new Promise<T>((resolve, reject) => {
            const transaction = database.transaction(storeName, mode);
            const request = run(transaction.objectStore(storeName));
            transaction.oncomplete = () => resolve(request.result);
            // A failed request aborts the transaction too. Only `abort` is
            // handled, because `transaction.error` is still null at `error`.
            transaction.onabort = () =>
                reject(
                    transaction.error ??
                        new Error("The offline transaction was aborted."),
                );
        });
    } finally {
        database.close();
    }
}
