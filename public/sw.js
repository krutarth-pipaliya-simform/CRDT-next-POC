importScripts("/sw-push.js");

/*
 * Converge service worker: offline pages and the offline outbox (FR-22).
 * Push notifications live in sw-push.js. Served as is, so no imports and no
 * build step; names shared with the app are in
 * src/features/pwa/lib/constants.ts and must match.
 *
 * Bump VERSION when the caches change shape: activation deletes every cache
 * of another version.
 */
(() => {
    "use strict";

    const VERSION = "v2";
    const CACHE_PREFIX = "converge-";
    const PAGES_CACHE_PREFIX = "converge-pages-";
    const SHELL_CACHE = `converge-shell-${VERSION}`;
    const STATIC_CACHE = `converge-static-${VERSION}`;
    const PAGES_CACHE = `${PAGES_CACHE_PREFIX}${VERSION}`;
    const CURRENT_CACHES = [SHELL_CACHE, STATIC_CACHE, PAGES_CACHE];

    const OFFLINE_URL = "/offline";
    const STATIC_PATH = "/_next/static/";
    const SESSION_HEADER = "x-converge-session";
    const SAVED_AT_HEADER = "x-converge-saved-at";
    const ANONYMOUS_SESSION = "none";

    const NAVIGATION_TIMEOUT_MS = 5000;
    const SYNC_TIMEOUT_MS = 20000;
    /** A saved page younger than this is not refreshed on a visit... */
    const FRESH_MS = 60 * 1000;
    /** ...and one older than this is not shown. Shorter than a session lasts. */
    const MAX_PAGE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
    const MAX_PAGES = 60;
    const MAX_STATIC = 600;
    const MAX_RETIRED = 50;
    /** Failures of our own server before a task is shown as refused. */
    const MAX_ATTEMPTS = 10;
    /** The pauses before asking again when nobody answered. */
    const QUICK_RETRY_DELAYS_MS = [1000, 3000, 10000];

    /** Answers that mean a page is gone, or no longer this person's. */
    const GONE_STATUSES = [401, 403, 404, 410];
    const NO_ACCESS_PATH = "/unauthorized";

    const DB_NAME = "converge-pwa";
    const DB_VERSION = 1;
    const OUTBOX_STORE = "outbox";
    const META_STORE = "meta";
    const SYNC_TAG = "converge-outbox";
    const SYNC_URL = "/api/sync/tasks";

    // `next dev` reuses asset URLs between edits, so cache-first would serve
    // yesterday's code. The app registers "/sw.js?dev=1" there.
    const IS_DEV = new URL(self.location.href).searchParams.has("dev");

    const ignore = () => undefined;

    // ---- IndexedDB ---------------------------------------------------------

    /** Same schema as src/features/pwa/lib/pwa-db.ts. */
    function openDb() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                request.result.createObjectStore(OUTBOX_STORE, {
                    keyPath: "key",
                });
                request.result.createObjectStore(META_STORE, {
                    keyPath: "name",
                });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () =>
                reject(
                    request.error ??
                        new Error("The offline database could not be opened."),
                );
        });
    }

    async function withStore(name, mode, run) {
        const db = await openDb();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(name, mode);
                const request = run(transaction.objectStore(name));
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
            db.close();
        }
    }

    // ---- Whose pages are saved ---------------------------------------------
    //
    // Saved pages belong to one sign-in, named by the id the proxy puts on
    // every signed-in page. Three rules keep one person's pages away from the
    // next person on a shared browser:
    //  1. A page is stored only for the sign-in that rendered it, and another
    //     sign-in (or none) answering wipes everything first. Only the
    //     header of a server response says who is signed in: a tab may have
    //     been open since before that changed.
    //  2. A sign-in that ended is "retired" and never stores a page again, so
    //     a response still on its way when it ended is dropped.
    //  3. `epoch` moves on every wipe; a request that started before a wipe
    //     cannot store after it.
    // Reads and writes of this state run one at a time through `exclusive`.

    let epoch = 0;
    let queue = Promise.resolve();

    function exclusive(task) {
        const run = queue.then(task);
        queue = run.catch(ignore);
        return run;
    }

    async function readSession() {
        const saved = await withStore(META_STORE, "readonly", (store) =>
            store.get("session"),
        );
        return (
            saved ?? { name: "session", id: null, userId: null, retired: [] }
        );
    }

    function writeSession(session) {
        return withStore(META_STORE, "readwrite", (store) =>
            store.put({ name: "session", ...session }),
        );
    }

    async function deletePages() {
        const names = await caches.keys();
        await Promise.all(
            names
                .filter((name) => name.startsWith(PAGES_CACHE_PREFIX))
                .map((name) => caches.delete(name)),
        );
    }

    /**
     * Inside `exclusive`: the server answered for sign-in `id`, so it is the
     * current one. False if it has ended (a late answer).
     */
    async function adoptSession(id) {
        const session = await readSession();
        if (session.retired.includes(id)) return false;
        if (session.id === id) return true;

        await deletePages();
        const retired = session.id
            ? [...session.retired, session.id].slice(-MAX_RETIRED)
            : session.retired;
        await writeSession({ id, userId: null, retired });
        return true;
    }

    /** Note who the current sign-in is. False when the tab's is not it. */
    function identifyUser(sessionId, userId) {
        return exclusive(async () => {
            const session = await readSession();
            if (session.id !== sessionId) return false;
            if (session.userId !== userId) {
                await writeSession({ ...session, userId });
            }
            return true;
        });
    }

    /**
     * Delete every saved page. `retire` ends the sign-in for good (an
     * explicit sign-out), along with the one the page signing out was
     * rendered for; without it the same sign-in may start again.
     */
    function wipePages({ retire = false, sessionId = null } = {}) {
        epoch += 1;
        return exclusive(async () => {
            // Pages first: they must go even if IndexedDB is unavailable.
            await deletePages();
            const session = await readSession();
            const ended = retire
                ? [...new Set([session.id, sessionId])].filter(
                      (id) => id && !session.retired.includes(id),
                  )
                : [];
            await writeSession({
                id: null,
                userId: null,
                retired: [...session.retired, ...ended].slice(-MAX_RETIRED),
                lastEnded: retire ? ended : (session.lastEnded ?? []),
            });
        });
    }

    /** Signing out failed, so what it ended is still live. */
    function restoreSession() {
        return exclusive(async () => {
            const session = await readSession();
            const lastEnded = session.lastEnded ?? [];
            await writeSession({
                ...session,
                retired: session.retired.filter(
                    (id) => !lastEnded.includes(id),
                ),
                lastEnded: [],
            });
        });
    }

    // ---- Saved pages -------------------------------------------------------

    /** The workspace a path is inside, or null. */
    function workspaceOf(pathname) {
        const first = pathname.split("/")[1] ?? "";
        return /^c[a-z0-9]{20,}$/.test(first) ? first : null;
    }

    /**
     * Pages worth reading offline: the dashboard, the profile and most pages
     * inside a workspace. An allow-list, so a page with a secret in its URL
     * (invites, password resets) is never stored by accident.
     *
     * Not a single document: the editor starts from the text in the page and
     * saves by itself, so an old copy would overwrite newer work.
     */
    function isSavablePath(pathname) {
        const [first, ...rest] = pathname.split("/").filter(Boolean);
        if (first === "dashboard" || first === "profile") {
            return rest.length === 0;
        }
        return (
            workspaceOf(pathname) !== null &&
            !(rest[0] === "documents" && rest.length > 1) &&
            !rest.includes("unauthorized") &&
            !rest.includes("billing")
        );
    }

    function pageKey(url) {
        const key = new URL(url.href);
        key.hash = "";
        return key.href;
    }

    function isSavable(url, response) {
        return (
            response.status === 200 &&
            response.type === "basic" &&
            !response.redirected &&
            isSavablePath(url.pathname) &&
            (response.headers.get("content-type") ?? "").includes("text/html")
        );
    }

    async function trimCache(cache, limit) {
        const keys = await cache.keys();
        // Oldest first: the Cache API lists entries in insertion order.
        await Promise.all(
            keys
                .slice(0, Math.max(0, keys.length - limit))
                .map((key) => cache.delete(key)),
        );
    }

    /** Delete the copies of one page, whatever their query string. */
    function forgetPage(url) {
        return exclusive(async () => {
            const cache = await caches.open(PAGES_CACHE);
            await cache.delete(pageKey(url), {
                ignoreSearch: true,
                ignoreVary: true,
            });
        });
    }

    /** Delete every saved page of a workspace, and what is on its way. */
    function forgetWorkspace(workspaceId) {
        epoch += 1;
        return exclusive(async () => {
            const cache = await caches.open(PAGES_CACHE);
            const keys = await cache.keys();
            await Promise.all(
                keys
                    .filter(
                        (key) =>
                            workspaceOf(new URL(key.url).pathname) ===
                            workspaceId,
                    )
                    .map((key) => cache.delete(key, { ignoreVary: true })),
            );
        });
    }

    /**
     * Ask the server again, this time following redirects to see where they
     * lead, and delete what this person can no longer open. An answer that
     * is not the app's own (no session header) or a server error deletes
     * nothing.
     */
    async function recheckAccess(url) {
        const response = await fetch(url.href, {
            credentials: "same-origin",
            headers: { accept: "text/html" },
        });
        await response.body?.cancel();
        const id = response.headers.get(SESSION_HEADER);
        if (id === ANONYMOUS_SESSION) return wipePages();
        const gone = GONE_STATUSES.includes(response.status);
        if (!id || !(response.redirected || gone)) return undefined;

        const workspaceId = workspaceOf(url.pathname);
        const landedOn = new URL(response.url).pathname;
        const isWorkspaceRoot = pageKey(url).endsWith(`/${workspaceId}`);
        if (
            workspaceId &&
            (landedOn === NO_ACCESS_PATH || (gone && isWorkspaceRoot))
        ) {
            return forgetWorkspace(workspaceId);
        }
        return forgetPage(url);
    }

    /** The access-denied page is showing: find out which workspace is lost. */
    async function recheckWorkspaces() {
        const cache = await caches.open(PAGES_CACHE);
        const saved = (await cache.keys()).map((key) =>
            workspaceOf(new URL(key.url).pathname),
        );
        for (const workspaceId of new Set(saved)) {
            if (workspaceId) {
                await recheckAccess(
                    new URL(`/${workspaceId}`, self.location.origin),
                );
            }
        }
    }

    /**
     * Look at a page the server just sent: wipe on signs of a finished
     * session, delete copies of what is gone, save the page if it may be
     * saved. Consumes `response`.
     */
    async function processPage(url, response, startedAt) {
        const workspaceId = workspaceOf(url.pathname);
        // Where a navigation is redirected to cannot be read from here.
        if (response.type === "opaqueredirect") {
            return workspaceId ? recheckAccess(url) : undefined;
        }

        const id = response.headers.get(SESSION_HEADER);
        if (id === ANONYMOUS_SESSION) {
            await response.body?.cancel();
            return wipePages();
        }
        if (!id) {
            await response.body?.cancel();
            return undefined;
        }

        const savable = isSavable(url, response);
        // Read it all before taking the lock, so a slow page cannot hold up
        // a wipe.
        const html = savable ? await response.text() : null;
        if (!savable) await response.body?.cancel();

        const saved = await exclusive(async () => {
            if (startedAt !== epoch) return false;
            if (!(await adoptSession(id)) || html === null) return false;
            const headers = new Headers({
                "content-type": response.headers.get("content-type"),
                // Or the browser could bring the page back with its Back
                // button after signing out.
                "cache-control": "no-store",
                [SESSION_HEADER]: id,
                [SAVED_AT_HEADER]: String(Date.now()),
            });
            const cache = await caches.open(PAGES_CACHE);
            // Re-inserted, so trimming drops the least recently seen.
            await cache.delete(pageKey(url), { ignoreVary: true });
            await cache.put(pageKey(url), new Response(html, { headers }));
            await trimCache(cache, MAX_PAGES);
            return true;
        });
        if (saved && !IS_DEV) {
            await saveAssets(html, STATIC_CACHE);
            await trimCache(await caches.open(STATIC_CACHE), MAX_STATIC);
        }

        if (GONE_STATUSES.includes(response.status)) {
            await forgetPage(url);
            // Only this page, or the whole workspace?
            if (workspaceId) {
                await recheckAccess(
                    new URL(`/${workspaceId}`, self.location.origin),
                );
            }
        }
        return undefined;
    }

    /** The saved copy of a page, if the current sign-in has a recent one. */
    function findPage(url) {
        return exclusive(async () => {
            const session = await readSession();
            if (!session.id) return null;

            const cache = await caches.open(PAGES_CACHE);
            const key = pageKey(url);
            const hit =
                (await cache.match(key, { ignoreVary: true })) ??
                (await cache.match(key, {
                    ignoreVary: true,
                    ignoreSearch: true,
                }));
            if (!hit || hit.headers.get(SESSION_HEADER) !== session.id) {
                return null;
            }
            const savedAt = Number(hit.headers.get(SAVED_AT_HEADER));
            if (!(Date.now() - savedAt < MAX_PAGE_AGE_MS)) return null;
            return { response: hit, savedAt };
        }).catch(() => null);
    }

    /**
     * Save the page a tab is on. Navigating inside the app fetches React
     * payloads, never the page's HTML, so without this only pages that were
     * opened by a full load would exist offline.
     *
     * When the tab's sign-in is not the known one, the answer's header also
     * settles who is signed in; a page that cannot be saved is replaced by
     * the dashboard for that.
     */
    async function savePageInView(url, sessionId) {
        if (url.origin !== self.location.origin) return;
        const { id } = await exclusive(readSession);
        const known = id === sessionId;
        const savable = isSavablePath(url.pathname);
        if (known) {
            if (!savable) return;
            const saved = await findPage(url);
            if (saved && Date.now() - saved.savedAt < FRESH_MS) return;
        }

        const target = savable
            ? url
            : new URL("/dashboard", self.location.origin);
        const startedAt = epoch;
        const response = await fetch(target.href, {
            credentials: "same-origin",
            redirect: "manual",
            headers: { accept: "text/html" },
        });
        await processPage(target, response, startedAt);
    }

    // ---- Build assets ------------------------------------------------------

    function assetUrls(html) {
        const found = html.match(/\/_next\/static\/[^"'\\\s)<>]+/g) ?? [];
        return [...new Set(found)];
    }

    /** Keep the scripts and styles a saved page needs to run. */
    async function saveAssets(html, cacheName) {
        const cache = await caches.open(cacheName);
        await Promise.all(
            assetUrls(html).map(async (path) => {
                if (await cache.match(path, { ignoreVary: true })) return;
                const response = await fetch(path);
                if (response.status === 200) await cache.put(path, response);
            }),
        );
    }

    async function respondWithAsset(event) {
        const cache = await caches.open(STATIC_CACHE);
        const shell = await caches.open(SHELL_CACHE);
        const hit =
            (await cache.match(event.request, { ignoreVary: true })) ??
            (await shell.match(event.request, { ignoreVary: true }));
        if (hit) return hit;

        const response = await fetch(event.request);
        if (response.status === 200) {
            event.waitUntil(
                cache.put(event.request, response.clone()).catch(ignore),
            );
        }
        return response;
    }

    // ---- Navigations -------------------------------------------------------

    /** Client id -> when the copy it is showing was saved. */
    const savedCopyClients = new Map();

    async function offlinePage() {
        const shell = await caches.open(SHELL_CACHE);
        return (
            (await shell.match(OFFLINE_URL, { ignoreVary: true })) ??
            new Response("You are offline.", {
                status: 503,
                headers: { "content-type": "text/plain; charset=utf-8" },
            })
        );
    }

    async function respondToNavigation(event, url, network) {
        let timer;
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve("slow"), NAVIGATION_TIMEOUT_MS);
        });
        const first = await Promise.race([
            network.catch(() => "failed"),
            timeout,
        ]);
        clearTimeout(timer);
        if (typeof first !== "string") return first;

        const saved = await findPage(url);
        if (saved) {
            if (event.resultingClientId) {
                savedCopyClients.set(event.resultingClientId, saved.savedAt);
            }
            return saved.response;
        }
        // Slow with nothing saved: keep waiting, it may still arrive.
        if (first === "slow") {
            return network.catch(() => offlinePage());
        }
        return offlinePage();
    }

    function handleNavigation(event, url) {
        const startedAt = epoch;
        let copy = null;
        const network = fetch(event.request).then((response) => {
            // Cloned before the browser starts reading it.
            copy = response.clone();
            return response;
        });
        event.waitUntil(
            network
                .then(() => processPage(url, copy, startedAt))
                .catch(ignore),
        );
        event.respondWith(respondToNavigation(event, url, network));
    }

    // ---- Outbox ------------------------------------------------------------

    /**
     * What to do with an entry after an answer:
     *  - "sent": it exists on the server now.
     *  - "keep": signed out, or someone else is; it waits for its author.
     *  - "reject": the server will never take it; the author is told.
     *  - "fail": our server could not create it. Tried again, but not for
     *    ever: a task it can never store must not wait unseen.
     *  - "retry": anything else, including an answer that is not ours (a
     *    captive portal, a proxy's error page). Nothing is dropped on a guess.
     */
    async function readVerdict(response) {
        const body = await response.json().catch(() => null);
        if (body?.success === true && response.ok) return { action: "sent" };
        if (body?.success === false) {
            if (body.code === "SIGNED_OUT" || body.code === "WRONG_ACCOUNT") {
                return { action: "keep" };
            }
            if (body.code === "INVALID" || body.code === "FORBIDDEN") {
                return { action: "reject", error: String(body.error) };
            }
            if (body.code === "FAILED") return { action: "fail" };
        }
        return { action: "retry" };
    }

    function sendEntry(entry) {
        return fetch(SYNC_URL, {
            method: "POST",
            credentials: "same-origin",
            redirect: "manual",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                ...entry.task,
                workspaceId: entry.workspaceId,
                clientKey: entry.key,
                userId: entry.userId,
            }),
            signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
        });
    }

    async function announce(message) {
        const windows = await self.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
        });
        for (const client of windows) client.postMessage(message);
    }

    /** Change an entry, unless its author discarded it meanwhile. */
    function updateEntry(entry, changes) {
        return withStore(OUTBOX_STORE, "readwrite", (store) => {
            const current = store.get(entry.key);
            current.onsuccess = () => {
                if (current.result) store.put({ ...current.result, ...changes });
            };
            return current;
        });
    }

    /**
     * One pass over a person's entries. What it returns is truthy when some
     * should be retried: "failed" when our server could not create one, which
     * counts against that task, or "unanswered" when only the connection is
     * to blame.
     */
    async function replayOnce(userId) {
        const entries = await withStore(OUTBOX_STORE, "readonly", (store) =>
            store.getAll(),
        );
        const mine = entries
            .filter((e) => e.userId === userId && e.status === "pending")
            .sort((a, b) => a.createdAt - b.createdAt);

        let retry = null;
        let sent = 0;
        let changed = false;
        for (const entry of mine) {
            let verdict;
            try {
                verdict = await readVerdict(await sendEntry(entry));
            } catch {
                // No connection: the rest would fail the same way.
                retry ??= "unanswered";
                break;
            }

            if (verdict.action === "keep") break;
            if (verdict.action === "fail") {
                const attempts = (entry.attempts ?? 0) + 1;
                if (attempts < MAX_ATTEMPTS) {
                    await updateEntry(entry, { attempts });
                    retry = "failed";
                    continue;
                }
                verdict = {
                    action: "reject",
                    error: "The server could not create this task after several attempts.",
                };
            }
            if (verdict.action === "retry") {
                retry ??= "unanswered";
                continue;
            }
            if (verdict.action === "sent") {
                await withStore(OUTBOX_STORE, "readwrite", (store) =>
                    store.delete(entry.key),
                );
                sent += 1;
            } else {
                await updateEntry(entry, {
                    status: "rejected",
                    error: verdict.error,
                });
            }
            changed = true;
        }

        if (changed) await announce({ type: "OUTBOX_CHANGED", sent });
        return retry;
    }

    let replaying = null;
    /** Whose entries to send; null stands for whoever is signed in. */
    const requested = new Set();

    /**
     * Every trigger (Background Sync, any tab coming online or loading) ends
     * up here, in the one active worker, so two of them never send the same
     * entry side by side. A trigger during a pass gets one more pass, because
     * it may stand for an entry the pass did not read.
     *
     * A tab names its own user. That is safe even when it is out of date: the
     * server refuses an entry whose author is not the one signed in.
     */
    function replayOutbox(userId = null) {
        requested.add(userId);
        replaying ??= (async () => {
            let retry = null;
            try {
                while (requested.size > 0) {
                    const asked = [...requested];
                    requested.clear();
                    const users = new Set();
                    for (const user of asked) {
                        users.add(
                            user ?? (await exclusive(readSession)).userId,
                        );
                    }
                    retry = null;
                    for (const user of users) {
                        const result = user && (await replayOnce(user));
                        if (result && retry !== "failed") retry = result;
                    }
                }
            } finally {
                replaying = null;
            }
            return retry;
        })();
        return replaying;
    }

    /**
     * Replay now. If that fails, the browser is asked to try again later, but
     * it may wait minutes, and `online` fires before the connection really
     * works. So when nobody answered, a few more tries follow shortly.
     */
    async function replayOrSchedule(userId) {
        let retry = await replayOutbox(userId);
        if (!retry) return;
        // Before the pauses: the browser may stop the worker during them.
        await self.registration.sync?.register(SYNC_TAG).catch(ignore);
        for (const delay of QUICK_RETRY_DELAYS_MS) {
            if (retry !== "unanswered") return;
            await new Promise((resolve) => setTimeout(resolve, delay));
            retry = await replayOutbox(userId);
        }
    }

    // ---- Events ------------------------------------------------------------

    self.addEventListener("install", (event) => {
        event.waitUntil(
            (async () => {
                // Without cookies: the shell is shared by everyone who uses
                // this browser.
                const response = await fetch(OFFLINE_URL, {
                    cache: "reload",
                    credentials: "omit",
                });
                if (response.status !== 200 || response.redirected) {
                    throw new Error("The offline page could not be loaded");
                }
                const html = await response.clone().text();
                const shell = await caches.open(SHELL_CACHE);
                await shell.put(OFFLINE_URL, response);
                // Beside the page, in the cache that is never trimmed.
                if (!IS_DEV) await saveAssets(html, SHELL_CACHE);
            })(),
        );
        // No skipWaiting: the page offers the update and sends SKIP_WAITING.
    });

    self.addEventListener("activate", (event) => {
        event.waitUntil(
            (async () => {
                const names = await caches.keys();
                await Promise.all(
                    names
                        .filter(
                            (name) =>
                                name.startsWith(CACHE_PREFIX) &&
                                !CURRENT_CACHES.includes(name),
                        )
                        .map((name) => caches.delete(name)),
                );
                await self.clients.claim();
            })(),
        );
    });

    self.addEventListener("fetch", (event) => {
        const { request } = event;
        const url = new URL(request.url);
        if (url.origin !== self.location.origin) return;

        // Auth.js' own sign-out page posts here, past our sign-out button.
        if (
            request.method === "POST" &&
            url.pathname === "/api/auth/signout"
        ) {
            event.waitUntil(wipePages({ retire: true }).catch(ignore));
            return;
        }
        if (request.method !== "GET") return;

        if (url.pathname.startsWith(STATIC_PATH)) {
            if (!IS_DEV) event.respondWith(respondWithAsset(event));
            return;
        }

        // API routes (SSE streams among them) are never touched, even when
        // one is opened as a page.
        if (url.pathname.startsWith("/api/")) return;
        if (request.mode === "navigate") handleNavigation(event, url);

        // Everything else goes to the network untouched. That includes React
        // Server Component requests: when one fails, Next.js falls back to a
        // full navigation to the same URL, which lands in handleNavigation
        // and gets the saved copy or the offline page.
    });

    self.addEventListener("sync", (event) => {
        if (event.tag !== SYNC_TAG) return;
        event.waitUntil(
            replayOutbox().then((retry) => {
                // A rejected promise makes the browser retry with backoff.
                if (retry) throw new Error("Some tasks are still waiting");
            }),
        );
    });

    async function handleMessage(event) {
        const message = event.data;
        switch (message?.type) {
            case "PAGE_VIEW": {
                const { sessionId, userId } = message;
                await savePageInView(new URL(message.url), sessionId).catch(
                    ignore,
                );
                if (await identifyUser(sessionId, userId)) {
                    await replayOrSchedule(userId);
                }
                return undefined;
            }
            case "PAGE_SOURCE":
                return {
                    savedAt: savedCopyClients.get(event.source?.id) ?? null,
                };
            case "REPLAY":
                return replayOrSchedule(message.userId);
            case "SIGN_OUT":
                return wipePages({
                    retire: true,
                    sessionId: message.sessionId,
                });
            case "RECHECK_ACCESS":
                return recheckWorkspaces();
            case "SIGN_OUT_FAILED":
                return restoreSession();
            case "SIGNED_OUT":
                return wipePages();
            case "SKIP_WAITING":
                return self.skipWaiting();
            default:
                return undefined;
        }
    }

    self.addEventListener("message", (event) => {
        event.waitUntil(
            handleMessage(event)
                .catch(ignore)
                .then((result) => event.ports[0]?.postMessage(result ?? null)),
        );
    });
})();
