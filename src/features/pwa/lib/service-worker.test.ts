import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { createFakeIndexedDb } from "@/test/fake-indexed-db";

import * as constants from "./constants";

const ORIGIN = "https://app.test";
const WORKSPACE = "cmworkspace00000000000001";
const BOARD = `/${WORKSPACE}/tasks`;
const SOURCE = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");

type Handler = (event: Record<string, unknown>) => void;
type FetchMock = jest.Mock<
    Promise<Response>,
    [string | { url: string }, RequestInit?]
>;

/** A same-origin network answer; constructed responses are not `basic`. */
function answer(
    body: string,
    init: ResponseInit = {},
    type = "basic",
): Response {
    const response = new Response(body, init);
    Object.defineProperty(response, "type", { value: type });
    response.clone = () => answer(body, init, type);
    return response;
}

function page(session: string, body = "<html>page</html>"): Response {
    return answer(body, {
        headers: {
            "content-type": "text/html; charset=utf-8",
            [constants.SESSION_HEADER]: session,
        },
    });
}

function json(status: number, body: unknown): Response {
    return answer(JSON.stringify(body), { status });
}

/** What `fetch` resolves with after following redirects to `path`. */
function landedOn(path: string, session: string, status = 200): Response {
    const response = answer("", {
        status,
        headers: { [constants.SESSION_HEADER]: session },
    });
    Object.defineProperty(response, "url", { value: `${ORIGIN}${path}` });
    Object.defineProperty(response, "redirected", { value: true });
    return response;
}

const redirect = () => answer("", {}, "opaqueredirect");

function createFakeCaches() {
    const stores = new Map<string, Map<string, Response>>();
    const href = (key: string | { url: string }) =>
        new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
    const bare = (url: string) => url.split("?")[0];

    function makeCache(entries: Map<string, Response>) {
        return {
            match: async (
                key: string | { url: string },
                options?: { ignoreSearch?: boolean },
            ) => {
                const wanted = href(key);
                const hit = options?.ignoreSearch
                    ? [...entries].find(([url]) => bare(url) === bare(wanted))
                    : ([wanted, entries.get(wanted)] as const);
                return hit?.[1]?.clone();
            },
            put: async (key: string | { url: string }, value: Response) => {
                entries.set(href(key), value);
            },
            delete: async (
                key: string | { url: string },
                options?: { ignoreSearch?: boolean },
            ) => {
                const wanted = href(key);
                for (const url of [...entries.keys()]) {
                    const same = options?.ignoreSearch
                        ? bare(url) === bare(wanted)
                        : url === wanted;
                    if (same) entries.delete(url);
                }
            },
            keys: async () => [...entries.keys()].map((url) => ({ url })),
        };
    }

    return {
        open: async (name: string) => {
            const entries = stores.get(name) ?? new Map<string, Response>();
            stores.set(name, entries);
            return makeCache(entries);
        },
        keys: async () => [...stores.keys()],
        delete: async (name: string) => stores.delete(name),
        /** Paths saved in every cache whose name starts with `prefix`. */
        saved: (prefix: string) =>
            [...stores]
                .filter(([name]) => name.startsWith(prefix))
                .flatMap(([, entries]) => [...entries.keys()])
                .map((url) => url.replace(ORIGIN, "")),
    };
}

/** Runs the real `public/sw.js` against in-memory browser APIs. */
function startWorker(search = "") {
    const handlers = new Map<string, Handler>();
    const caches = createFakeCaches();
    const indexedDB = createFakeIndexedDb();
    const fetchMock: FetchMock = jest.fn();
    const tab = { postMessage: jest.fn() };
    const registerSync = jest.fn().mockResolvedValue(undefined);
    const importScripts = jest.fn();
    const self = {
        location: new URL(`${ORIGIN}/sw.js${search}`),
        addEventListener: (name: string, handler: Handler) =>
            handlers.set(name, handler),
        clients: {
            claim: jest.fn().mockResolvedValue(undefined),
            matchAll: jest.fn().mockResolvedValue([tab]),
        },
        registration: { sync: { register: registerSync } },
        skipWaiting: jest.fn().mockResolvedValue(undefined),
    };
    vm.runInNewContext(SOURCE, {
        self,
        importScripts,
        caches,
        indexedDB,
        fetch: fetchMock,
        Response,
        Headers,
        URL,
        AbortSignal,
        // Looked up per call, so fake timers installed later apply.
        setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
        clearTimeout: (timer: NodeJS.Timeout) => clearTimeout(timer),
    });

    /** Fires an event; resolves with the response once all work is done. */
    async function fire(
        name: string,
        event: Record<string, unknown> = {},
    ): Promise<Response | undefined> {
        const work: Promise<unknown>[] = [];
        let response: Promise<Response> | undefined;
        handlers.get(name)?.({
            ...event,
            waitUntil: (promise: Promise<unknown>) => work.push(promise),
            respondWith: (promise: Promise<Response>) => {
                response = promise;
            },
        });
        const result = await response;
        for (const promise of work) await promise;
        return result;
    }

    return {
        caches,
        indexedDB,
        fetchMock,
        tab,
        registerSync,
        importScripts,
        self,
        fire,
        navigate: (target: string, extra: Record<string, unknown> = {}) =>
            fire("fetch", {
                request: {
                    url: `${ORIGIN}${target}`,
                    method: "GET",
                    mode: "navigate",
                },
                ...extra,
            }),
        request: (target: string, method = "GET") =>
            fire("fetch", {
                request: { url: `${ORIGIN}${target}`, method, mode: "cors" },
            }),
        async send(data: unknown, source?: { id: string }) {
            const port = { postMessage: jest.fn() };
            await fire("message", { data, source, ports: [port] });
            return port.postMessage.mock.calls[0]?.[0];
        },
        pages: () => caches.saved(constants.PAGES_CACHE_PREFIX),
    };
}

type Worker = ReturnType<typeof startWorker>;

function offline(worker: Worker): void {
    worker.fetchMock.mockReset();
    worker.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
}

function view(
    worker: Worker,
    url: string,
    sessionId = "s1",
    userId = "user-a",
) {
    return worker.send({ type: "PAGE_VIEW", url, userId, sessionId });
}

async function install(worker: Worker): Promise<void> {
    worker.fetchMock.mockResolvedValueOnce(answer("offline page"));
    await worker.fire("install");
}

async function signIn(
    worker: Worker,
    sessionId: string,
    userId: string,
): Promise<void> {
    worker.fetchMock.mockResolvedValueOnce(page(sessionId));
    await worker.send({
        type: "PAGE_VIEW",
        url: `${ORIGIN}/dashboard`,
        userId,
        sessionId,
    });
}

function addEntry(worker: Worker, overrides: Record<string, unknown> = {}) {
    worker.indexedDB.seed(constants.PWA_DB_NAME, constants.OUTBOX_STORE, {
        key: "k1",
        userId: "user-a",
        workspaceId: WORKSPACE,
        task: { title: "Written offline" },
        createdAt: 1,
        status: "pending",
        ...overrides,
    });
}

function outbox(worker: Worker) {
    return worker.indexedDB.rows(constants.PWA_DB_NAME, constants.OUTBOX_STORE);
}

afterEach(() => {
    jest.useRealTimers();
});

describe("shared names", () => {
    it.each([
        constants.SESSION_HEADER,
        constants.ANONYMOUS_SESSION,
        constants.PAGES_CACHE_PREFIX,
        constants.PWA_DB_NAME,
        constants.OUTBOX_STORE,
        constants.META_STORE,
        constants.OUTBOX_SYNC_TAG,
    ])("sw.js uses the app's %s", (name) => {
        expect(SOURCE).toContain(`"${name}"`);
    });

    it("sw.js opens the app's database version", () => {
        expect(SOURCE).toContain(`DB_VERSION = ${constants.PWA_DB_VERSION};`);
    });

    it("loads the push handlers first", () => {
        expect(SOURCE.startsWith('importScripts("/sw-push.js");')).toBe(true);
        expect(startWorker().importScripts).toHaveBeenCalledWith("/sw-push.js");
    });
});

describe("install and activate", () => {
    it("saves the offline page, without cookies, and its assets", async () => {
        const worker = startWorker();
        worker.fetchMock
            .mockResolvedValueOnce(
                answer('<script src="/_next/static/a.js"></script>'),
            )
            .mockResolvedValueOnce(answer("js"));
        await worker.fire("install");

        expect(worker.fetchMock.mock.calls[0]).toEqual([
            "/offline",
            expect.objectContaining({ credentials: "omit" }),
        ]);
        // Its assets too: the static cache is trimmed, this one is not.
        expect(worker.caches.saved("converge-shell-")).toEqual([
            "/offline",
            "/_next/static/a.js",
        ]);
        offline(worker);
        const script = await worker.request("/_next/static/a.js");
        expect(await script?.text()).toBe("js");
        expect(worker.self.skipWaiting).not.toHaveBeenCalled();
    });

    it("does not install without the offline page", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(answer("no", { status: 500 }));
        await expect(worker.fire("install")).rejects.toThrow("offline page");
    });

    it("deletes caches of other versions, and only its own", async () => {
        const worker = startWorker();
        for (const name of ["converge-pages-v1", "converge-static-v1", "x"]) {
            await worker.caches.open(name);
        }
        await install(worker);
        await worker.fire("activate");
        const names = await worker.caches.keys();
        expect(names).toContain("x");
        expect(names).toContain("converge-shell-v2");
        expect(names).not.toContain("converge-pages-v1");
        expect(names).not.toContain("converge-static-v1");
        expect(worker.self.clients.claim).toHaveBeenCalled();
    });

    it("updates only when asked", async () => {
        const worker = startWorker();
        await worker.send({ type: "SKIP_WAITING" });
        expect(worker.self.skipWaiting).toHaveBeenCalled();
    });
});

describe("navigations", () => {
    it("saves a page and shows it when the network is gone", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(page("s1", "board"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([BOARD]);

        offline(worker);
        const shown = await worker.navigate(BOARD, { resultingClientId: "c1" });
        expect(await shown?.text()).toBe("board");
        expect(
            await worker.send({ type: "PAGE_SOURCE" }, { id: "c1" }),
        ).toEqual({ savedAt: expect.any(Number) });
        expect(
            await worker.send({ type: "PAGE_SOURCE" }, { id: "c2" }),
        ).toEqual({ savedAt: null });
    });

    it("falls back to a copy with another query string", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(page("s1", "analytics"));
        await worker.navigate(`/${WORKSPACE}/analytics?range=7d`);
        offline(worker);
        const shown = await worker.navigate(`/${WORKSPACE}/analytics`);
        expect(await shown?.text()).toBe("analytics");
    });

    it("shows the offline page when nothing is saved", async () => {
        const worker = startWorker();
        await install(worker);
        offline(worker);
        const shown = await worker.navigate(BOARD);
        expect(await shown?.text()).toBe("offline page");
    });

    it("prefers the network's answer, even an error", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(page("s1"));
        await worker.navigate(BOARD);
        worker.fetchMock.mockResolvedValueOnce(answer("bad", { status: 500 }));
        expect((await worker.navigate(BOARD))?.status).toBe(500);
    });

    it("shows the saved copy when the network is too slow", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(page("s1", "saved"));
        await worker.navigate(BOARD);

        jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick"] });
        let arrive: (response: Response) => void = () => undefined;
        worker.fetchMock.mockReturnValueOnce(
            new Promise((resolve) => {
                arrive = resolve;
            }),
        );
        const shown = worker.navigate(BOARD);
        await jest.advanceTimersByTimeAsync(5000);
        arrive(page("s1", "late"));
        expect(await (await shown)?.text()).toBe("saved");

        // The late answer still refreshed the copy.
        offline(worker);
        expect(await (await worker.navigate(BOARD))?.text()).toBe("late");
    });

    it("does not show a copy older than a week", async () => {
        const worker = startWorker();
        await install(worker);
        worker.fetchMock.mockResolvedValueOnce(page("s1", "old"));
        await worker.navigate(BOARD);
        offline(worker);
        const week = 7 * 24 * 60 * 60 * 1000;
        const now = Date.now();
        const cache = await worker.caches.open("converge-pages-v2");
        await cache.put(
            BOARD,
            answer("old", {
                headers: {
                    [constants.SESSION_HEADER]: "s1",
                    "x-converge-saved-at": String(now - week - 1000),
                },
            }),
        );
        const shown = await worker.navigate(BOARD);
        expect(await shown?.text()).toBe("offline page");
    });
});

describe("what is never saved", () => {
    it.each([
        "/invite/secret-token",
        "/reset-password?token=abc",
        "/unauthorized",
        `/${WORKSPACE}/unauthorized`,
        `/${WORKSPACE}/settings/billing`,
        `/${WORKSPACE}/documents/cmdocument000000000000001`,
        "/design-system",
    ])("%s", async (target) => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(page("s1"));
        await worker.navigate(target);
        expect(worker.pages()).toEqual([]);
    });

    it("errors, redirects, non-HTML and pages without a session", async () => {
        const worker = startWorker();
        const headers = {
            "content-type": "text/html",
            [constants.SESSION_HEADER]: "s1",
        };
        const redirected = page("s1");
        redirected.clone = () => {
            const copy = page("s1");
            Object.defineProperty(copy, "redirected", { value: true });
            return copy;
        };
        for (const response of [
            answer("x", { status: 500, headers }),
            answer("x", { headers }, "opaqueredirect"),
            answer("{}", {
                headers: { ...headers, "content-type": "application/json" },
            }),
            answer("x", { headers: { "content-type": "text/html" } }),
            redirected,
        ]) {
            worker.fetchMock.mockResolvedValueOnce(response);
            await worker.navigate(BOARD);
        }
        expect(worker.pages()).toEqual([]);
    });

    it("leaves API, streams, RSC and other origins to the browser", async () => {
        const worker = startWorker();
        expect(await worker.request("/api/live")).toBeUndefined();
        expect(await worker.navigate("/api/uploads/chat/x")).toBeUndefined();
        expect(await worker.request(`${BOARD}?_rsc=1`)).toBeUndefined();
        expect(await worker.request(BOARD, "POST")).toBeUndefined();
        await worker.fire("fetch", {
            request: {
                url: "https://other.test/",
                method: "GET",
                mode: "navigate",
            },
        });
        expect(worker.fetchMock).not.toHaveBeenCalled();
    });
});

describe("one person's pages never reach the next", () => {
    async function withSavedBoard() {
        const worker = startWorker();
        await install(worker);
        worker.fetchMock.mockResolvedValueOnce(page("s1", "private to A"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([BOARD]);
        return worker;
    }

    it("wipes on sign-out", async () => {
        const worker = await withSavedBoard();
        await worker.send({ type: "SIGN_OUT" });
        expect(worker.pages()).toEqual([]);
        offline(worker);
        const shown = await worker.navigate(BOARD);
        expect(await shown?.text()).toBe("offline page");
    });

    it("wipes on Auth.js' own sign-out page", async () => {
        const worker = await withSavedBoard();
        await worker.request("/api/auth/signout", "POST");
        expect(worker.pages()).toEqual([]);
    });

    it("wipes when a sign-in page answers (an expired session)", async () => {
        const worker = await withSavedBoard();
        worker.fetchMock.mockResolvedValueOnce(
            page(constants.ANONYMOUS_SESSION),
        );
        await worker.navigate("/login");
        expect(worker.pages()).toEqual([]);
    });

    it("wipes when the app says nobody is signed in", async () => {
        const worker = await withSavedBoard();
        await worker.send({ type: "SIGNED_OUT" });
        expect(worker.pages()).toEqual([]);
    });

    it("wipes when another sign-in's page answers", async () => {
        const worker = await withSavedBoard();
        worker.fetchMock.mockResolvedValueOnce(page("s2"));
        await worker.navigate("/dashboard");
        expect(worker.pages()).toEqual(["/dashboard"]);
    });

    it("wipes when another account opens a page in the app", async () => {
        const worker = await withSavedBoard();
        await signIn(worker, "s2", "user-b");
        expect(worker.pages()).toEqual(["/dashboard"]);
    });

    it("drops a page that was on its way when the user signed out", async () => {
        const worker = await withSavedBoard();
        let arrive: (response: Response) => void = () => undefined;
        worker.fetchMock.mockReturnValueOnce(
            new Promise((resolve) => {
                arrive = resolve;
            }),
        );
        const navigation = worker.navigate("/dashboard");
        await worker.send({ type: "SIGN_OUT" });
        arrive(page("s1"));
        await navigation;
        expect(worker.pages()).toEqual([]);
    });

    it("drops a page requested between the wipe and the server's sign-out", async () => {
        const worker = await withSavedBoard();
        await worker.send({ type: "SIGN_OUT" });
        worker.fetchMock.mockResolvedValueOnce(page("s1"));
        await worker.navigate("/dashboard");
        expect(worker.pages()).toEqual([]);
        // Nor does an open tab of the old session bring it back.
        await signIn(worker, "s1", "user-a");
        expect(worker.pages()).toEqual([]);
    });

    it("does not let the old session's late page replace the new one's", async () => {
        const worker = await withSavedBoard();
        await signIn(worker, "s2", "user-b");
        worker.fetchMock.mockResolvedValueOnce(page("s1", "private to A"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual(["/dashboard"]);
    });

    it("keeps the current sign-in when an old tab reports a page", async () => {
        const worker = startWorker();
        await signIn(worker, "s2", "user-b");
        // The server answers for the cookie, which is the new sign-in's.
        worker.fetchMock.mockResolvedValue(page("s2", "B's board"));
        await view(worker, `${ORIGIN}${BOARD}`, "s1", "user-a");

        offline(worker);
        const shown = await worker.navigate(BOARD);
        expect(await shown?.text()).toBe("B's board");

        worker.fetchMock.mockReset();
        worker.fetchMock.mockResolvedValue(json(201, { success: true }));
        addEntry(worker, { userId: "user-a" });
        await worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG });
        expect(worker.fetchMock).not.toHaveBeenCalled();
    });

    it("does not take a tab's word for who is signed in", async () => {
        const worker = startWorker();
        offline(worker);
        await view(worker, `${ORIGIN}${BOARD}`, "s1");
        worker.fetchMock.mockReset();
        worker.fetchMock.mockResolvedValue(page("s2"));
        await worker.navigate(BOARD);
        // "s1" was never current, so it was not retired either.
        worker.fetchMock.mockResolvedValue(page("s1"));
        await worker.navigate("/dashboard");
        expect(worker.pages()).toEqual(["/dashboard"]);
    });

    it("ends the sign-in of the page even if it was not known", async () => {
        const worker = startWorker();
        await worker.send({ type: "SIGN_OUT", sessionId: "s1" });
        worker.fetchMock.mockResolvedValueOnce(page("s1"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([]);
    });

    it("saves again after a sign-out that failed", async () => {
        const worker = await withSavedBoard();
        await worker.send({ type: "SIGN_OUT", sessionId: "s1" });
        await worker.send({ type: "SIGN_OUT_FAILED" });
        worker.fetchMock.mockResolvedValueOnce(page("s1"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([BOARD]);
    });

    it("still deletes the pages when IndexedDB is unavailable", async () => {
        const worker = await withSavedBoard();
        worker.indexedDB.failOpen();
        await worker.send({ type: "SIGN_OUT" });
        expect(worker.pages()).toEqual([]);
        // And saves nothing it could not tie to a session.
        worker.fetchMock.mockResolvedValueOnce(page("s2"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([]);
    });
});

describe("saving the page in view", () => {
    it("fetches the HTML once, then not again while it is fresh", async () => {
        const worker = startWorker();
        const view = {
            type: "PAGE_VIEW",
            url: `${ORIGIN}${BOARD}`,
            userId: "user-a",
            sessionId: "s1",
        };
        worker.fetchMock.mockResolvedValue(page("s1"));
        await worker.send(view);
        await worker.send(view);
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
        expect(worker.pages()).toEqual([BOARD]);
    });

    it("never fetches another origin", async () => {
        const worker = startWorker();
        await view(worker, "https://evil.test/dashboard");
        expect(worker.fetchMock).not.toHaveBeenCalled();
    });

    it("does not fetch a document, only who is signed in", async () => {
        const worker = startWorker();
        const document = `${ORIGIN}/${WORKSPACE}/documents/cmdocument1`;
        worker.fetchMock.mockResolvedValue(page("s1"));
        await view(worker, document);
        await view(worker, document);
        expect(worker.fetchMock.mock.calls.map(([url]) => url)).toEqual([
            `${ORIGIN}/dashboard`,
        ]);
        expect(worker.pages()).toEqual(["/dashboard"]);
    });

    it("keeps the copy out of the browser's back/forward cache", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValue(page("s1"));
        await view(worker, `${ORIGIN}${BOARD}`);
        offline(worker);
        const shown = await worker.navigate(BOARD);
        expect(shown?.headers.get("cache-control")).toBe("no-store");
    });
});

describe("losing access", () => {
    const OTHER = "/cmworkspace00000000000002";

    async function withSavedWorkspaces() {
        const worker = startWorker();
        for (const target of [
            BOARD,
            `/${WORKSPACE}/settings?tab=a`,
            `/${WORKSPACE}/settings?tab=b`,
            `${OTHER}/tasks`,
            "/dashboard",
        ]) {
            worker.fetchMock.mockResolvedValueOnce(page("s1"));
            await worker.navigate(target);
        }
        expect(worker.pages()).toHaveLength(5);
        worker.fetchMock.mockReset();
        return worker;
    }

    it("to one page deletes its copies, whatever their query", async () => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock
            .mockResolvedValueOnce(redirect())
            .mockResolvedValueOnce(
                landedOn(`/${WORKSPACE}/unauthorized`, "s1"),
            );
        await worker.navigate(`/${WORKSPACE}/settings`);
        expect(worker.pages()).toEqual([BOARD, `${OTHER}/tasks`, "/dashboard"]);
    });

    it("to a workspace deletes everything saved of it", async () => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock
            .mockResolvedValueOnce(redirect())
            .mockResolvedValueOnce(landedOn("/unauthorized", "s1"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toEqual([`${OTHER}/tasks`, "/dashboard"]);
    });

    it("is also noticed from the access-denied page", async () => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock.mockImplementation(async (target) =>
            String(target).includes(WORKSPACE)
                ? landedOn("/unauthorized", "s1")
                : page("s1"),
        );
        await worker.send({ type: "RECHECK_ACCESS" });
        expect(worker.pages()).toEqual([`${OTHER}/tasks`, "/dashboard"]);
    });

    it.each([401, 403, 404, 410])("deletes the page on %i", async (status) => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock
            .mockResolvedValueOnce(
                answer("", {
                    status,
                    headers: { [constants.SESSION_HEADER]: "s1" },
                }),
            )
            .mockResolvedValueOnce(page("s1"));
        await worker.navigate(BOARD);
        expect(worker.pages()).not.toContain(BOARD);
        expect(worker.pages()).toHaveLength(4);
    });

    it.each([
        ["a server error", 500],
        ["a 403 that is not the app's", 403],
    ])("is not concluded from %s", async (_name, status) => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock.mockResolvedValue(answer("", { status }));
        await worker.navigate(BOARD);
        expect(worker.pages()).toHaveLength(5);
    });

    it("is not concluded when the redirect cannot be followed", async () => {
        const worker = await withSavedWorkspaces();
        worker.fetchMock
            .mockResolvedValueOnce(redirect())
            .mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await worker.navigate(BOARD);
        expect(worker.pages()).toHaveLength(5);
    });
});

describe("build assets", () => {
    it("are served from the cache after the first request", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValueOnce(answer("js"));
        await worker.request("/_next/static/chunk.js");
        const again = await worker.request("/_next/static/chunk.js");
        expect(await again?.text()).toBe("js");
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
    });

    it("are not cached when missing", async () => {
        const worker = startWorker();
        worker.fetchMock.mockResolvedValue(answer("", { status: 404 }));
        await worker.request("/_next/static/gone.js");
        expect(worker.caches.saved("converge-static-")).toEqual([]);
    });

    it("are left alone in development", async () => {
        const worker = startWorker("?dev=1");
        expect(await worker.request("/_next/static/a.js")).toBeUndefined();
    });
});

describe("outbox replay", () => {
    async function withEntry(overrides: Record<string, unknown> = {}) {
        const worker = startWorker();
        await signIn(worker, "s1", "user-a");
        addEntry(worker, overrides);
        worker.fetchMock.mockReset();
        return worker;
    }

    /** Asks for a replay and lets the pauses between its tries pass. */
    async function replayWithPauses(worker: Worker) {
        jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick"] });
        const done = worker.send({ type: "REPLAY" });
        await jest.advanceTimersByTimeAsync(60_000);
        await done;
    }

    it("sends the entry with its key and author, then removes it", async () => {
        const worker = await withEntry();
        worker.fetchMock.mockResolvedValue(json(201, { success: true }));
        await worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG });

        const [url, init] = worker.fetchMock.mock.calls[0];
        expect(url).toBe("/api/sync/tasks");
        expect(JSON.parse(String(init?.body))).toEqual({
            title: "Written offline",
            workspaceId: WORKSPACE,
            clientKey: "k1",
            userId: "user-a",
        });
        expect(outbox(worker)).toEqual([]);
        expect(worker.tab.postMessage).toHaveBeenCalledWith({
            type: "OUTBOX_CHANGED",
            sent: 1,
        });
    });

    it("ignores other sync tags", async () => {
        const worker = await withEntry();
        await worker.fire("sync", { tag: "something-else" });
        expect(worker.fetchMock).not.toHaveBeenCalled();
    });

    it("sends in the order written", async () => {
        const worker = await withEntry({ createdAt: 2 });
        addEntry(worker, { key: "k0", createdAt: 1 });
        worker.fetchMock.mockImplementation(async () =>
            json(201, { success: true }),
        );
        await worker.send({ type: "REPLAY" });
        const keys = worker.fetchMock.mock.calls.map(
            ([, init]) => JSON.parse(String(init?.body)).clientKey,
        );
        expect(keys).toEqual(["k0", "k1"]);
    });

    it("never sends another account's entry", async () => {
        const worker = await withEntry({ userId: "user-b" });
        await worker.send({ type: "REPLAY" });
        expect(worker.fetchMock).not.toHaveBeenCalled();
        expect(outbox(worker)).toHaveLength(1);
    });

    it("sends nothing after sign-out and keeps the entry", async () => {
        const worker = await withEntry();
        await worker.send({ type: "SIGN_OUT" });
        await worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG });
        expect(worker.fetchMock).not.toHaveBeenCalled();
        expect(outbox(worker)).toHaveLength(1);
    });

    it.each([
        [401, "SIGNED_OUT"],
        [409, "WRONG_ACCOUNT"],
    ])("keeps the entry on %i without retrying", async (status, code) => {
        const worker = await withEntry();
        worker.fetchMock.mockResolvedValue(
            json(status, { success: false, code, error: "" }),
        );
        await worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG });
        expect(outbox(worker)).toEqual([
            expect.objectContaining({ status: "pending" }),
        ]);
        expect(worker.registerSync).not.toHaveBeenCalled();
    });

    it.each([
        [403, "FORBIDDEN"],
        [400, "INVALID"],
    ])(
        "marks the entry refused on %i, with the reason",
        async (status, code) => {
            const worker = await withEntry();
            worker.fetchMock.mockResolvedValue(
                json(status, { success: false, code, error: "Not allowed" }),
            );
            await worker.send({ type: "REPLAY" });
            expect(outbox(worker)).toEqual([
                expect.objectContaining({
                    status: "rejected",
                    error: "Not allowed",
                }),
            ]);
            expect(worker.tab.postMessage).toHaveBeenCalledWith({
                type: "OUTBOX_CHANGED",
                sent: 0,
            });
        },
    );

    it("sends for the user a tab names, after a needless wipe", async () => {
        const worker = await withEntry();
        await worker.send({ type: "SIGNED_OUT" });
        worker.fetchMock.mockResolvedValue(json(201, { success: true }));
        await worker.send({ type: "REPLAY", userId: "user-a" });
        expect(outbox(worker)).toEqual([]);
    });

    it("shows a task the server keeps failing on as refused", async () => {
        const worker = await withEntry();
        worker.fetchMock.mockImplementation(async () =>
            json(500, { success: false, code: "FAILED", error: "" }),
        );
        for (let i = 0; i < 9; i += 1) await worker.send({ type: "REPLAY" });
        expect(outbox(worker)).toEqual([
            expect.objectContaining({ status: "pending", attempts: 9 }),
        ]);
        await worker.send({ type: "REPLAY" });
        expect(outbox(worker)).toEqual([
            expect.objectContaining({
                status: "rejected",
                error: expect.stringContaining("several attempts"),
                task: { title: "Written offline" },
            }),
        ]);
    });

    it("does not count an outage against the task", async () => {
        const worker = await withEntry();
        offline(worker);
        for (let i = 0; i < 3; i += 1) await replayWithPauses(worker);
        // Each time a first try and three quick ones, more than a failing
        // server gets.
        expect(worker.fetchMock).toHaveBeenCalledTimes(12);
        expect(outbox(worker)).toEqual([
            expect.objectContaining({ status: "pending" }),
        ]);
        // A tab asks this way when it believes it is online: if it is not,
        // the browser has to take over.
        expect(worker.registerSync).toHaveBeenCalledWith(
            constants.OUTBOX_SYNC_TAG,
        );
    });

    it.each([
        ["a server error", json(500, { success: false, code: "FAILED" })],
        ["a proxy's 403 page", answer("<html>", { status: 403 })],
        ["a captive portal's 200 page", answer("<html>Log in</html>")],
        [
            "a foreign-origin refusal",
            json(403, { success: false, code: "BAD_ORIGIN" }),
        ],
    ])("keeps the entry and retries after %s", async (_name, response) => {
        const worker = await withEntry();
        worker.fetchMock.mockResolvedValue(response);
        await replayWithPauses(worker);
        expect(outbox(worker)).toEqual([
            expect.objectContaining({ status: "pending" }),
        ]);
        expect(worker.registerSync).toHaveBeenCalledWith(
            constants.OUTBOX_SYNC_TAG,
        );
    });

    it("tries again shortly when the connection was not up yet", async () => {
        const worker = await withEntry();
        // `online` has fired, but the first two requests still fail.
        worker.fetchMock
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockImplementation(async () => json(201, { success: true }));
        await replayWithPauses(worker);
        expect(outbox(worker)).toEqual([]);
        expect(worker.fetchMock).toHaveBeenCalledTimes(3);
        expect(worker.tab.postMessage).toHaveBeenCalledWith({
            type: "OUTBOX_CHANGED",
            sent: 1,
        });
    });

    it("also does so where Background Sync is missing or refused", async () => {
        const worker = await withEntry();
        worker.registerSync.mockRejectedValue(new Error("Permission denied"));
        worker.fetchMock
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockImplementation(async () => json(201, { success: true }));
        await replayWithPauses(worker);
        expect(outbox(worker)).toEqual([]);
    });

    it("leaves a failing server alone until the next trigger", async () => {
        const worker = await withEntry();
        worker.fetchMock.mockImplementation(async () =>
            json(500, { success: false, code: "FAILED", error: "" }),
        );
        await replayWithPauses(worker);
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects the sync event when offline, so the browser retries", async () => {
        const worker = await withEntry();
        offline(worker);
        await expect(
            worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG }),
        ).rejects.toThrow("still waiting");
        expect(outbox(worker)).toHaveLength(1);
    });

    it("sends an entry once when two tabs and a sync ask together", async () => {
        const worker = await withEntry();
        worker.fetchMock.mockImplementation(async () =>
            json(201, { success: true }),
        );
        await Promise.all([
            worker.send({ type: "REPLAY" }),
            worker.send({ type: "REPLAY" }),
            worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG }),
        ]);
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
    });

    it("picks up an entry added while a replay is running", async () => {
        const worker = await withEntry();
        let first = true;
        worker.fetchMock.mockImplementation(async () => {
            if (first) {
                first = false;
                addEntry(worker, { key: "k2", createdAt: 2 });
                void worker.send({ type: "REPLAY" });
            }
            return json(201, { success: true });
        });
        await worker.send({ type: "REPLAY" });
        expect(outbox(worker)).toEqual([]);
    });

    it("sends waiting entries when their author opens the app", async () => {
        const worker = await withEntry();
        worker.fetchMock.mockResolvedValue(json(200, { success: true }));
        await worker.send({
            type: "PAGE_VIEW",
            url: `${ORIGIN}/dashboard`,
            userId: "user-a",
            sessionId: "s1",
        });
        expect(outbox(worker)).toEqual([]);
    });
});

describe("database failures", () => {
    // The sync event is where a database error leaves the worker.
    const sync = (worker: Worker) =>
        worker.fire("sync", { tag: constants.OUTBOX_SYNC_TAG });

    it("reports the error that aborted a transaction", async () => {
        const worker = startWorker();
        const error = new DOMException("disk full", "QuotaExceededError");
        worker.indexedDB.failRequests(error);
        await expect(sync(worker)).rejects.toBe(error);
    });

    it("reports an Error when a transaction aborts without one", async () => {
        const worker = startWorker();
        worker.indexedDB.failRequests(null);
        await expect(sync(worker)).rejects.toThrow("was aborted");
    });

    it("reports an Error when the database cannot open without one", async () => {
        const worker = startWorker();
        worker.indexedDB.failOpen(null);
        await expect(sync(worker)).rejects.toThrow("could not be opened");
    });
});
