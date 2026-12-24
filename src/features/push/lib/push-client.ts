import { reportCallFailure } from "@/lib/report-error";

import {
    checkPushSubscriptionAction,
    subscribeToPushAction,
    unsubscribeFromPushAction,
} from "../actions/push-subscription";

export type PushSupport = "supported" | "needs-install" | "unsupported";

/** Shared with public/sw-push.js: keep the three in step. */
const LOCK_NAME = "push-subscription";
const ROTATION_CACHE = "push-state";
const ROTATION_KEY = "/push-rotation";
const ROTATION_TIMEOUT_MS = 10_000;

/** The server or the browser's push service could not be used right now. */
class PushUnavailableError extends Error {}

/** How browsers name a refusal, an unreachable push service and a timeout. */
const EXPECTED_FAILURES = ["NotAllowedError", "AbortError", "TimeoutError"];

/** Reports a failure of the calls below, unless it is one users run into. */
export function reportPushFailure(label: string, error: unknown): void {
    const isExpected =
        error instanceof PushUnavailableError ||
        (error instanceof DOMException &&
            EXPECTED_FAILURES.includes(error.name));
    if (!isExpected) reportCallFailure(label, error);
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Runs one change to this browser's subscription at a time, across tabs and
 * the service worker: a check that starts while another tab is turning push
 * on would find a subscription the server does not know yet and drop it.
 * Without Web Locks it still holds within the page.
 */
function withPushLock<T>(run: () => Promise<T>): Promise<T> {
    if ("locks" in navigator) {
        return new Promise((resolve, reject) => {
            navigator.locks
                .request(LOCK_NAME, () => run().then(resolve, reject))
                .catch(reject);
        });
    }
    const result = chain.then(run);
    chain = result.catch(() => undefined);
    return result;
}

/** How long to wait for the service worker before giving up on turning on. */
const WORKER_TIMEOUT_MS = 10_000;

/**
 * How long to wait for the browser's push service. `subscribe()` has no limit
 * of its own and never settles while that service cannot be reached.
 */
const SUBSCRIBE_TIMEOUT_MS = 20_000;

export function getPushSupport(): PushSupport {
    if (
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window
    ) {
        return "supported";
    }
    // iOS and iPadOS only offer push to an app on the Home Screen. An iPad
    // calls itself a Mac, but no Mac has a touch screen.
    const isIos =
        /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return isIos ? "needs-install" : "unsupported";
}

export async function getBrowserSubscription(): Promise<PushSubscription | null> {
    if (getPushSupport() !== "supported") return null;
    const registration = await navigator.serviceWorker.getRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Removes notifications already on screen: they are someone else's now. */
export async function closeShownNotifications(): Promise<void> {
    if (!("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const shown = (await registration?.getNotifications()) ?? [];
    shown.forEach((notification) => notification.close());
}

/**
 * Finishes a replacement the service worker could not report: the browser
 * has a new subscription while the server still knows the old one. True when
 * the server now has the new one for this account.
 */
async function finishRotation(
    subscription: PushSubscription,
): Promise<boolean> {
    if (!("caches" in window)) return false;
    const cache = await caches.open(ROTATION_CACHE);
    const oldEndpoint = await (await cache.match(ROTATION_KEY))?.text();
    if (!oldEndpoint) return false;

    const response = await fetch("/api/push/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldEndpoint, subscription }),
        // Other tabs wait for the lock this runs under.
        signal: AbortSignal.timeout(ROTATION_TIMEOUT_MS),
    });
    // Kept for next time: the server has not decided.
    if (response.status >= 500)
        throw new PushUnavailableError("Push rotation failed");
    await cache.delete(ROTATION_KEY);
    return response.status === 204;
}

async function check(): Promise<boolean> {
    // Nothing to check, so do not wait for a tab that is turning push on:
    // that can take as long as the browser's push service does.
    if (!(await getBrowserSubscription())) return false;
    return withPushLock(reconcile);
}

async function reconcile(): Promise<boolean> {
    const subscription = await getBrowserSubscription();
    if (!subscription) return false;

    const result = await checkPushSubscriptionAction({
        endpoint: subscription.endpoint,
    });
    if (!result.success)
        throw new PushUnavailableError("Push subscription check failed");
    if (result.data.owned) return true;
    if (await finishRotation(subscription)) return true;

    // Someone else's, left by a session that expired instead of logging out.
    await subscription.unsubscribe();
    await closeShownNotifications();
    return false;
}

let pending: Promise<boolean> | null = null;

/**
 * Whether this browser is on for the signed-in account. A subscription that
 * belongs to anyone else is dropped, so they are not delivered here. Rejects
 * when the server cannot say. Concurrent callers share one check.
 */
export function reconcilePushSubscription(): Promise<boolean> {
    pending ??= check().finally(() => {
        pending = null;
    });
    return pending;
}

function decodeKey(publicKey: string): Uint8Array<ArrayBuffer> {
    const base64 = publicKey.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function usesKey(
    subscription: PushSubscription,
    key: Uint8Array<ArrayBuffer>,
): boolean {
    const current = subscription.options.applicationServerKey;
    if (!current) return false;
    const bytes = new Uint8Array(current);
    return (
        bytes.length === key.length && bytes.every((byte, i) => byte === key[i])
    );
}

/**
 * Whether the subscription was made for another VAPID key than the server
 * signs with now. The push service then refuses every push, silently.
 */
export async function hasOutdatedKey(publicKey: string): Promise<boolean> {
    const subscription = await getBrowserSubscription();
    return (
        subscription !== null && !usesKey(subscription, decodeKey(publicKey))
    );
}

/** `work`, or null when it takes longer than `ms`. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            work,
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), ms);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
    const registration = await within(
        navigator.serviceWorker.ready,
        // `ready` never settles when no worker was registered.
        WORKER_TIMEOUT_MS,
    );
    if (!registration) throw new PushUnavailableError("No service worker");
    return registration;
}

/** Subscribes this browser; permission must already be granted. */
export async function enablePush(
    publicKey: string,
): Promise<{ success: true } | { success: false; error: string }> {
    const { pushManager } = await readyRegistration();
    return withPushLock(() => subscribe(pushManager, decodeKey(publicKey)));
}

async function subscribe(
    pushManager: PushManager,
    key: Uint8Array<ArrayBuffer>,
): Promise<{ success: true } | { success: false; error: string }> {
    // A browser refuses to subscribe with a new key while an old one stands.
    const existing = await pushManager.getSubscription();
    if (existing && !usesKey(existing, key)) await existing.unsubscribe();

    const subscribing = pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
    });
    const subscription = await within(subscribing, SUBSCRIBE_TIMEOUT_MS);
    if (!subscription) {
        // It may still succeed later. The server does not know that one, so
        // the check drops it, unless another attempt has registered it.
        void subscribing
            .then(() => reconcilePushSubscription())
            .catch(() => undefined);
        return {
            success: false,
            error: "Your browser could not reach its notification service. Check your connection, or try again later.",
        };
    }

    const saved = await subscribeToPushAction(
        // toJSON() also has expirationTime; the plain copy is what an action
        // can receive.
        JSON.parse(JSON.stringify(subscription)),
    ).catch((error: unknown) => {
        reportCallFailure("[push] subscribe call failed", error);
        return {
            success: false as const,
            error: "Notifications could not be turned on. Check your connection and try again.",
        };
    });
    // Never leave the browser subscribed while the server does not know it.
    if (!saved.success) await subscription.unsubscribe();
    return saved;
}

/** Unsubscribing locally is what stops delivery; the row is tidied after. */
export function disablePush(): Promise<void> {
    return withPushLock(unsubscribe);
}

async function unsubscribe(): Promise<void> {
    const subscription = await getBrowserSubscription();
    if (!subscription) return;
    await subscription.unsubscribe();
    // If this fails, the next push gets a 410 and the row is removed then.
    await unsubscribeFromPushAction({ endpoint: subscription.endpoint }).catch(
        () => undefined,
    );
}
