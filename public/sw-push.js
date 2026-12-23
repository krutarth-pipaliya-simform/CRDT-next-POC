/*
 * Web Push handlers (FR-22), loaded by sw.js with importScripts. Everything is
 * inside one function because imported scripts share sw.js's global scope.
 */
(() => {
    const ICON = "/icons/icon-192.png";
    const FALLBACK = {
        title: "New notification",
        body: "Open the app to see what is new.",
    };

    // Shared with src/features/push/lib/push-client.ts: keep them in step.
    const LOCK_NAME = "push-subscription";
    const ROTATION_CACHE = "push-state";
    const ROTATION_KEY = "/push-rotation";
    const REPORT_TIMEOUT_MS = 10000;
    const SUBSCRIBE_TIMEOUT_MS = 20000;
    const RETRY_DELAYS_MS = [0, 3000, 10000];

    const text = (value) =>
        typeof value === "string" && value.trim() !== "" ? value : null;

    /** The payload's link on this origin; anything else becomes the start page. */
    function sameOriginUrl(href) {
        const home = new URL("/dashboard", self.location.origin);
        if (typeof href !== "string") return home.href;
        try {
            const url = new URL(href, self.location.origin);
            // A blob: URL also has the origin of the page that made it.
            const isPage = /^https?:$/.test(url.protocol);
            return isPage && url.origin === self.location.origin
                ? url.href
                : home.href;
        } catch {
            return home.href;
        }
    }

    function readPayload(data) {
        try {
            const payload = data?.json();
            return payload && typeof payload === "object" ? payload : {};
        } catch {
            return {};
        }
    }

    /*
     * A notification is shown for every push, even when a window of the app is
     * focused and has its own toast. Subscriptions are `userVisibleOnly`:
     * Safari revokes one that receives silent pushes, and Chrome only
     * tolerates them within a budget. A focused window makes it quiet instead.
     */
    async function show(data) {
        const payload = readPayload(data);
        const title = text(payload.title);
        const windows = await self.clients
            .matchAll({ type: "window", includeUncontrolled: true })
            .catch(() => []);

        await self.registration.showNotification(title ?? FALLBACK.title, {
            body: title ? (text(payload.body) ?? "") : FALLBACK.body,
            icon: ICON,
            // The same notification twice replaces itself.
            tag: text(payload.id) ?? "notification",
            silent: windows.some((client) => client.focused),
            data: { url: sameOriginUrl(payload.href) },
        });
    }

    /*
     * Focuses the window already on the page, else opens one. A window on
     * another page is left alone: navigating it could throw away unsent text.
     */
    async function open(url) {
        const windows = await self.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
        });
        const target = new URL(url);
        const existing = windows.find((client) => {
            const current = new URL(client.url);
            return (
                current.origin === target.origin &&
                current.pathname === target.pathname &&
                current.search === target.search
            );
        });
        if (existing) await existing.focus();
        else await self.clients.openWindow(url);
    }

    /** The server's verdict on a replacement, or null if it gave none. */
    async function report(oldEndpoint, subscription) {
        for (const delay of RETRY_DELAYS_MS) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            try {
                const response = await fetch("/api/push/subscription", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        oldEndpoint,
                        subscription: subscription.toJSON(),
                    }),
                    // The page waits for the lock this runs under.
                    signal: AbortSignal.timeout(REPORT_TIMEOUT_MS),
                });
                if (response.status < 500) return response.status === 204;
            } catch {
                // Offline: try again.
            }
        }
        return null;
    }

    /*
     * The browser replaced the subscription. The server only accepts the new
     * one if the signed-in account owned the old one. The old endpoint is
     * saved first, so when the server cannot be reached the app finishes the
     * job the next time it is opened. Without an old subscription there is
     * nothing to follow, and the settings page shows push as off.
     */
    async function follow(event) {
        const old = event.oldSubscription;
        if (!old) return;
        const cache = await self.caches.open(ROTATION_CACHE);
        await cache.put(ROTATION_KEY, new Response(old.endpoint));

        const run = async () => {
            const subscription =
                event.newSubscription ??
                (await Promise.race([
                    self.registration.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: old.options.applicationServerKey,
                    }),
                    // Never settles while the push service is unreachable.
                    new Promise((resolve) =>
                        setTimeout(resolve, SUBSCRIBE_TIMEOUT_MS),
                    ),
                ]));
            // The app finishes the job if it still succeeds later.
            if (!subscription) return;
            const accepted = await report(old.endpoint, subscription);
            if (accepted === null) return;
            await cache.delete(ROTATION_KEY);
            // Not this account's: do not stay subscribed for nobody.
            if (!accepted) await subscription.unsubscribe();
        };
        const { locks } = self.navigator;
        await (locks ? locks.request(LOCK_NAME, run) : run());
    }

    self.addEventListener("push", (event) => {
        event.waitUntil(show(event.data));
    });
    self.addEventListener("notificationclick", (event) => {
        event.notification.close();
        event.waitUntil(open(sameOriginUrl(event.notification.data?.url)));
    });
    self.addEventListener("pushsubscriptionchange", (event) => {
        event.waitUntil(follow(event));
    });
})();
