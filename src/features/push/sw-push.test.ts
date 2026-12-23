import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

const SOURCE = readFileSync(join(process.cwd(), "public/sw-push.js"), "utf8");
const ORIGIN = "https://app.example.com";

interface FakeWindow {
    url: string;
    focused: boolean;
    focus: jest.Mock;
}

function windowAt(path: string, focused = false): FakeWindow {
    return { url: ORIGIN + path, focused, focus: jest.fn() };
}

/** Runs the real file in a bare worker-like scope and returns its handles. */
function loadWorker(windows: FakeWindow[] = []) {
    const handlers = new Map<string, (event: object) => void>();
    const showNotification = jest.fn().mockResolvedValue(undefined);
    const openWindow = jest.fn().mockResolvedValue(null);
    const subscribe = jest.fn();
    const fetchMock = jest.fn().mockResolvedValue({ status: 204 });
    const saved = new Map<string, string>();
    const lock = jest.fn((_: string, run: () => Promise<unknown>) => run());

    runInNewContext(SOURCE, {
        URL,
        fetch: fetchMock,
        AbortSignal: { timeout: () => undefined },
        Response: class {
            constructor(readonly body: string) {}
        },
        // Retry delays pass at once.
        setTimeout: (run: () => void) => setImmediate(run),
        self: {
            navigator: { locks: { request: lock } },
            caches: {
                open: async () => ({
                    put: async (key: string, value: { body: string }) =>
                        saved.set(key, value.body),
                    delete: async (key: string) => saved.delete(key),
                }),
            },
            location: { origin: ORIGIN },
            clients: {
                matchAll: jest.fn().mockResolvedValue(windows),
                openWindow,
            },
            registration: { showNotification, pushManager: { subscribe } },
            addEventListener: (type: string, handler: () => void) =>
                handlers.set(type, handler),
        },
    });

    async function dispatch(type: string, event: object) {
        let work: Promise<unknown> | undefined;
        handlers.get(type)?.({
            ...event,
            waitUntil: (promise: Promise<unknown>) => {
                work = promise;
            },
        });
        // Every handler has to hand its work to waitUntil, or the browser
        // may stop the worker halfway.
        expect(work).toBeDefined();
        await work;
    }

    return {
        dispatch,
        fetchMock,
        lock,
        openWindow,
        saved,
        showNotification,
        subscribe,
    };
}

const pushOf = (payload: unknown) => ({ data: { json: () => payload } });

describe("push", () => {
    it("shows the notification, tagged with its id", async () => {
        const worker = loadWorker();
        await worker.dispatch(
            "push",
            pushOf({ id: "n1", title: "Hi", body: "There", href: "/w1/chat" }),
        );
        expect(worker.showNotification).toHaveBeenCalledWith(
            "Hi",
            expect.objectContaining({
                body: "There",
                tag: "n1",
                silent: false,
                data: { url: `${ORIGIN}/w1/chat` },
            }),
        );
    });

    it.each([
        ["no data", { data: null }],
        [
            "text that is not JSON",
            {
                data: {
                    json: () => {
                        throw new SyntaxError("bad");
                    },
                },
            },
        ],
        ["null", pushOf(null)],
        ["a string", pushOf("hi")],
        ["wrong types", pushOf({ id: 1, title: {}, body: 2, href: 3 })],
    ])("still shows a generic notification for %s", async (_, event) => {
        const worker = loadWorker();
        await worker.dispatch("push", event);
        expect(worker.showNotification).toHaveBeenCalledWith(
            "New notification",
            expect.objectContaining({ data: { url: `${ORIGIN}/dashboard` } }),
        );
    });

    it.each([
        "https://evil.io/x",
        "//evil.io",
        "/\\evil.io",
        "javascript:1",
        `blob:${ORIGIN}/abc`,
    ])("replaces the foreign link %s", async (href) => {
        const worker = loadWorker();
        await worker.dispatch("push", pushOf({ title: "Hi", href }));
        expect(worker.showNotification.mock.calls[0]?.[1].data.url).toBe(
            `${ORIGIN}/dashboard`,
        );
    });

    it("is shown quietly, not dropped, while the app is focused", async () => {
        const worker = loadWorker([windowAt("/dashboard", true)]);
        await worker.dispatch("push", pushOf({ title: "Hi" }));
        expect(worker.showNotification).toHaveBeenCalledWith(
            "Hi",
            expect.objectContaining({ silent: true }),
        );
    });
});

describe("notificationclick", () => {
    const click = (url: unknown) => ({
        notification: { close: jest.fn(), data: { url } },
    });

    it("focuses the window already on that page", async () => {
        const other = windowAt("/dashboard");
        const match = windowAt("/w1/chat");
        const worker = loadWorker([other, match]);
        const event = click(`${ORIGIN}/w1/chat`);

        await worker.dispatch("notificationclick", event);

        expect(event.notification.close).toHaveBeenCalled();
        expect(match.focus).toHaveBeenCalled();
        expect(other.focus).not.toHaveBeenCalled();
        expect(worker.openWindow).not.toHaveBeenCalled();
    });

    it("opens a window when none is on that page", async () => {
        const worker = loadWorker([windowAt("/dashboard")]);
        await worker.dispatch("notificationclick", click(`${ORIGIN}/w1/tasks`));
        expect(worker.openWindow).toHaveBeenCalledWith(`${ORIGIN}/w1/tasks`);
    });

    it("never opens another origin", async () => {
        const worker = loadWorker();
        await worker.dispatch("notificationclick", click("https://evil.io"));
        expect(worker.openWindow).toHaveBeenCalledWith(`${ORIGIN}/dashboard`);
    });
});

describe("pushsubscriptionchange", () => {
    const old = {
        endpoint: "https://fcm.googleapis.com/old",
        options: { applicationServerKey: "key" },
    };
    const unsubscribe = jest.fn();
    const fresh = { toJSON: () => ({ endpoint: "new" }), unsubscribe };
    const change = { oldSubscription: old, newSubscription: fresh };

    it("subscribes again with the same key and reports both", async () => {
        const worker = loadWorker();
        worker.subscribe.mockResolvedValue(fresh);
        await worker.dispatch("pushsubscriptionchange", {
            oldSubscription: old,
        });
        expect(worker.subscribe).toHaveBeenCalledWith({
            userVisibleOnly: true,
            applicationServerKey: "key",
        });
        expect(JSON.parse(worker.fetchMock.mock.calls[0]?.[1].body)).toEqual({
            oldEndpoint: old.endpoint,
            subscription: { endpoint: "new" },
        });
    });

    it("lets go of the lock when the push service never answers", async () => {
        const worker = loadWorker();
        worker.subscribe.mockReturnValue(new Promise(() => {}));
        await worker.dispatch("pushsubscriptionchange", {
            oldSubscription: old,
        });
        expect(worker.fetchMock).not.toHaveBeenCalled();
        // For the app to finish, should it still succeed.
        expect(worker.saved.get("/push-rotation")).toBe(old.endpoint);
    });

    it("uses the browser's replacement, and stops without an old one", async () => {
        const worker = loadWorker();
        await worker.dispatch("pushsubscriptionchange", {
            oldSubscription: old,
            newSubscription: fresh,
        });
        expect(worker.subscribe).not.toHaveBeenCalled();
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);

        await worker.dispatch("pushsubscriptionchange", {});
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
    });

    it("works under the page's lock and clears its note when accepted", async () => {
        const worker = loadWorker();
        await worker.dispatch("pushsubscriptionchange", change);
        expect(worker.lock).toHaveBeenCalledWith(
            "push-subscription",
            expect.any(Function),
        );
        expect(worker.saved.size).toBe(0);
        expect(unsubscribe).not.toHaveBeenCalled();
    });

    it("retries when the server fails or cannot be reached", async () => {
        const worker = loadWorker();
        worker.fetchMock
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ status: 503 });
        await worker.dispatch("pushsubscriptionchange", change);
        expect(worker.fetchMock).toHaveBeenCalledTimes(3);
        expect(worker.saved.size).toBe(0);
    });

    it("keeps the old endpoint for the app when every attempt fails", async () => {
        const worker = loadWorker();
        worker.fetchMock.mockResolvedValue({ status: 500 });
        await worker.dispatch("pushsubscriptionchange", change);
        expect(worker.saved.get("/push-rotation")).toBe(old.endpoint);
        expect(unsubscribe).not.toHaveBeenCalled();
    });

    it("unsubscribes when the account did not own the old one", async () => {
        const worker = loadWorker();
        worker.fetchMock.mockResolvedValue({ status: 404 });
        await worker.dispatch("pushsubscriptionchange", change);
        expect(worker.fetchMock).toHaveBeenCalledTimes(1);
        expect(unsubscribe).toHaveBeenCalled();
        expect(worker.saved.size).toBe(0);
    });
});
