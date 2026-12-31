import type { WorkerRequest } from "../types";
import {
    OUTBOX_SYNC_TAG,
    SERVICE_WORKER_DEV_URL,
    SERVICE_WORKER_URL,
} from "./constants";

/** Background Sync is not in TypeScript's DOM types (Chromium only). */
interface SyncManagerLike {
    register: (tag: string) => Promise<void>;
}

function hasSyncManager(
    registration: ServiceWorkerRegistration,
): registration is ServiceWorkerRegistration & { sync: SyncManagerLike } {
    return "sync" in registration;
}

const ANSWER_TIMEOUT_MS = 2000;

/**
 * Production only: a worker in `next dev` would serve stale code. Set
 * `NEXT_PUBLIC_PWA_DEV="true"` to work on the PWA itself.
 */
export function isWorkerEnabled(): boolean {
    return (
        typeof navigator !== "undefined" &&
        "serviceWorker" in navigator &&
        (process.env.NODE_ENV === "production" ||
            process.env.NEXT_PUBLIC_PWA_DEV === "true")
    );
}

export function registerWorker(): Promise<ServiceWorkerRegistration> {
    return navigator.serviceWorker.register(
        process.env.NODE_ENV === "production"
            ? SERVICE_WORKER_URL
            : SERVICE_WORKER_DEV_URL,
        // `none` also re-checks the push script the worker imports.
        { scope: "/", updateViaCache: "none" },
    );
}

/**
 * In development without the flag, drop a worker left behind by a production
 * build on the same port: it would answer with that build's files.
 */
export async function unregisterLeftoverWorker(): Promise<void> {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
        return;
    }
    const registration = await navigator.serviceWorker.getRegistration("/");
    await registration?.unregister();
}

async function activeWorker(): Promise<ServiceWorker | null> {
    if (!isWorkerEnabled()) return null;
    const registration = await navigator.serviceWorker.getRegistration("/");
    return registration?.active ?? null;
}

/** Fire and forget, once a worker is running. */
export async function tellWorker(message: WorkerRequest): Promise<void> {
    if (!isWorkerEnabled()) return;
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage(message);
}

/**
 * Sends a message and waits until the worker has finished with it. `null`
 * when there is no worker or it did not answer in time.
 */
export async function askWorker(
    message: WorkerRequest,
): Promise<{ answer: unknown } | null> {
    const worker = await activeWorker();
    if (!worker) return null;

    return new Promise((resolve) => {
        const channel = new MessageChannel();
        const settle = (result: { answer: unknown } | null) => {
            clearTimeout(timer);
            channel.port1.close();
            resolve(result);
        };
        const timer = setTimeout(() => settle(null), ANSWER_TIMEOUT_MS);
        channel.port1.onmessage = (event) => settle({ answer: event.data });
        worker.postMessage(message, [channel.port2]);
    });
}

/** The outbox is emptied by the worker, so without one nothing is queued. */
export async function canQueueOffline(): Promise<boolean> {
    return "indexedDB" in window && (await activeWorker()) !== null;
}

/**
 * Has the outbox replayed as soon as there is a connection. Online, the
 * worker is asked right away, and schedules Background Sync itself if that
 * fails: registering a tag the browser is already backing off from would not
 * send anything for minutes. Offline, Background Sync waits for the
 * connection, even after the tab is closed; where it is missing, the worker
 * is asked again on `online` and on the next page load.
 */
export async function requestReplay(userId: string): Promise<void> {
    if (!isWorkerEnabled()) return;
    const registration = await navigator.serviceWorker.ready;
    if (!navigator.onLine && hasSyncManager(registration)) {
        try {
            await registration.sync.register(OUTBOX_SYNC_TAG);
            return;
        } catch {
            // Refused by the browser or the user: use the fallback.
        }
    }
    registration.active?.postMessage({
        type: "REPLAY",
        userId,
    } satisfies WorkerRequest);
}
