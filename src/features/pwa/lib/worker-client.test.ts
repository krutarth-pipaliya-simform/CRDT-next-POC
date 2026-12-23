/**
 * @jest-environment jsdom
 */
import { PAGES_CACHE_PREFIX, OUTBOX_SYNC_TAG } from "./constants";
import {
    forgetSavedPages,
    forgetSignedOutPages,
    getSavedCopyTime,
    recheckSavedPages,
    resumeSavingPages,
} from "./saved-pages";
import {
    askWorker,
    canQueueOffline,
    isWorkerEnabled,
    registerWorker,
    requestReplay,
    tellWorker,
    unregisterLeftoverWorker,
} from "./worker-client";

/** Both ends in one object: what is posted to port2 arrives at port1. */
class FakeMessageChannel {
    port1: { onmessage: ((event: unknown) => void) | null; close: () => void } =
        { onmessage: null, close: () => undefined };
    port2 = {
        postMessage: (data: unknown) => this.port1.onmessage?.({ data }),
    };
}

const postMessage = jest.fn();
const unregister = jest.fn();
const register = jest.fn();
const registerSync = jest.fn();
const deleteCache = jest.fn();
let registration: Record<string, unknown> | undefined;

/** The worker answers every question with `answer`. */
function workerAnswers(answer: unknown) {
    postMessage.mockImplementation(
        (_message, ports?: { postMessage: (data: unknown) => void }[]) =>
            ports?.[0]?.postMessage(answer),
    );
}

beforeEach(() => {
    postMessage.mockReset();
    registerSync.mockReset().mockResolvedValue(undefined);
    registration = { active: { postMessage }, unregister };
    process.env.NEXT_PUBLIC_PWA_DEV = "true";
    Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
            register,
            getRegistration: async () => registration,
            get ready() {
                return Promise.resolve(registration);
            },
        },
    });
    Object.defineProperty(globalThis, "MessageChannel", {
        configurable: true,
        value: FakeMessageChannel,
    });
    Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: {},
    });
    Object.defineProperty(window, "caches", {
        configurable: true,
        value: {
            keys: async () => [`${PAGES_CACHE_PREFIX}v1`, "other"],
            delete: deleteCache,
        },
    });
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete process.env.NEXT_PUBLIC_PWA_DEV;
});

describe("when the worker runs", () => {
    it("needs the flag outside production", async () => {
        expect(isWorkerEnabled()).toBe(true);
        delete process.env.NEXT_PUBLIC_PWA_DEV;
        expect(isWorkerEnabled()).toBe(false);
        await tellWorker({ type: "REPLAY", userId: "a" });
        await requestReplay("a");
        expect(await askWorker({ type: "PAGE_SOURCE" })).toBeNull();
        expect(await canQueueOffline()).toBe(false);
        expect(postMessage).not.toHaveBeenCalled();
    });

    it("registers the development variant outside production", () => {
        void registerWorker();
        expect(register).toHaveBeenCalledWith("/sw.js?dev=1", {
            scope: "/",
            updateViaCache: "none",
        });
    });

    it("can remove a leftover worker", async () => {
        await unregisterLeftoverWorker();
        expect(unregister).toHaveBeenCalled();
        registration = undefined;
        await expect(unregisterLeftoverWorker()).resolves.toBeUndefined();
    });
});

describe("askWorker", () => {
    it("resolves with the answer", async () => {
        workerAnswers("done");
        expect(await askWorker({ type: "SIGN_OUT", sessionId: "s1" })).toEqual({
            answer: "done",
        });
    });

    it("gives up on a silent worker", async () => {
        jest.useFakeTimers();
        const reply = askWorker({ type: "SIGN_OUT", sessionId: "s1" });
        await jest.advanceTimersByTimeAsync(2000);
        expect(await reply).toBeNull();
    });
});

describe("canQueueOffline", () => {
    it("needs an active worker to send the queue", async () => {
        expect(await canQueueOffline()).toBe(true);
        registration = undefined;
        expect(await canQueueOffline()).toBe(false);
    });
});

describe("requestReplay", () => {
    const goOffline = () =>
        jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    // The browser may be backing off from the tag, and then waits minutes.
    it("asks the worker now when online, even with Background Sync", async () => {
        registration = { ...registration, sync: { register: registerSync } };
        await requestReplay("a");
        expect(postMessage).toHaveBeenCalledWith({
            type: "REPLAY",
            userId: "a",
        });
        expect(registerSync).not.toHaveBeenCalled();
    });

    it("leaves it to Background Sync when offline", async () => {
        goOffline();
        registration = { ...registration, sync: { register: registerSync } };
        await requestReplay("a");
        expect(registerSync).toHaveBeenCalledWith(OUTBOX_SYNC_TAG);
        expect(postMessage).not.toHaveBeenCalled();
    });

    it("asks the worker when it is missing or refused", async () => {
        goOffline();
        await requestReplay("a");
        registerSync.mockRejectedValue(new Error("denied"));
        registration = { ...registration, sync: { register: registerSync } };
        await requestReplay("a");
        expect(postMessage.mock.calls).toEqual([
            [{ type: "REPLAY", userId: "a" }],
            [{ type: "REPLAY", userId: "a" }],
        ]);
    });
});

describe("saved pages", () => {
    it("are deleted by the worker on sign-out", async () => {
        workerAnswers(null);
        await forgetSavedPages("s1");
        expect(postMessage.mock.calls[0][0]).toEqual({
            type: "SIGN_OUT",
            sessionId: "s1",
        });
        expect(deleteCache).not.toHaveBeenCalled();
    });

    it("are deleted by the page when no worker answers", async () => {
        registration = undefined;
        await forgetSavedPages("s1");
        expect(deleteCache.mock.calls).toEqual([[`${PAGES_CACHE_PREFIX}v1`]]);
    });

    it("never hold up signing out", async () => {
        registration = undefined;
        deleteCache.mockRejectedValueOnce(new Error("blocked"));
        const log = jest.spyOn(console, "error").mockImplementation(() => {});
        await expect(forgetSavedPages("s1")).resolves.toBeUndefined();
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });

    it("tell the worker about a failed sign-out and a signed-out page", async () => {
        workerAnswers(null);
        await resumeSavingPages();
        await forgetSignedOutPages();
        await recheckSavedPages();
        expect(postMessage.mock.calls.map(([message]) => message)).toEqual([
            { type: "SIGN_OUT_FAILED" },
            { type: "SIGNED_OUT" },
            { type: "RECHECK_ACCESS" },
        ]);
    });

    it.each([
        [{ savedAt: 5 }, 5],
        [{ savedAt: null }, null],
        [null, null],
        ["nonsense", null],
    ])("read the time of the copy from %j", async (answer, expected) => {
        workerAnswers(answer);
        expect(await getSavedCopyTime()).toBe(expected);
    });
});
