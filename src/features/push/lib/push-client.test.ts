/**
 * @jest-environment jsdom
 */
import {
    checkPushSubscriptionAction,
    subscribeToPushAction,
    unsubscribeFromPushAction,
} from "@/features/push/actions/push-subscription";
import {
    disablePush,
    enablePush,
    getPushSupport,
    hasOutdatedKey,
    reconcilePushSubscription,
} from "@/features/push/lib/push-client";
import { unsubscribeOnSignOut } from "@/features/push/lib/unsubscribe-on-sign-out";
import {
    installLocks,
    installPushBrowser,
    makeBrowserSubscription,
    removePushBrowser,
} from "@/test/mock-push-browser";

jest.mock("@/features/push/actions/push-subscription", () => ({
    checkPushSubscriptionAction: jest.fn(),
    subscribeToPushAction: jest.fn(),
    unsubscribeFromPushAction: jest.fn(),
}));

const check = jest.mocked(checkPushSubscriptionAction);
const subscribe = jest.mocked(subscribeToPushAction);
const unsubscribe = jest.mocked(unsubscribeFromPushAction);
// "AQID" is the bytes 1, 2, 3
const KEY = "AQID";

let browser: ReturnType<typeof installPushBrowser>;

beforeEach(() => {
    browser = installPushBrowser();
    subscribe.mockResolvedValue({ success: true });
    unsubscribe.mockResolvedValue({ success: true });
});
afterEach(() => {
    removePushBrowser();
    jest.restoreAllMocks();
});

describe("getPushSupport", () => {
    it("reports support, a plain unsupported browser, and iOS", () => {
        expect(getPushSupport()).toBe("supported");
        removePushBrowser();
        expect(getPushSupport()).toBe("unsupported");
        jest.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
        expect(getPushSupport()).toBe("needs-install");
    });
});

describe("reconcilePushSubscription", () => {
    it("is off without asking the server when nothing is subscribed", async () => {
        expect(await reconcilePushSubscription()).toBe(false);
        expect(check).not.toHaveBeenCalled();
    });

    it("keeps a subscription the account owns, asking once for both callers", async () => {
        const current = makeBrowserSubscription();
        browser.getSubscription.mockResolvedValue(current);
        check.mockResolvedValue({ success: true, data: { owned: true } });

        const both = [reconcilePushSubscription(), reconcilePushSubscription()];
        expect(await Promise.all(both)).toEqual([true, true]);
        expect(check).toHaveBeenCalledTimes(1);
        expect(current.unsubscribe).not.toHaveBeenCalled();
    });

    it("drops one left behind by another account, with what it still shows", async () => {
        const current = makeBrowserSubscription();
        const shown = { close: jest.fn() };
        browser.getNotifications.mockResolvedValue([shown]);
        browser.getSubscription.mockResolvedValue(current);
        check.mockResolvedValue({ success: true, data: { owned: false } });

        expect(await reconcilePushSubscription()).toBe(false);
        expect(current.unsubscribe).toHaveBeenCalled();
        expect(shown.close).toHaveBeenCalled();
    });

    describe("after a replacement the worker could not report", () => {
        const fetchMock = jest.fn();
        const old = "https://fcm.googleapis.com/fcm/send/old";
        let current: ReturnType<typeof makeBrowserSubscription>;

        beforeEach(() => {
            Object.assign(globalThis, { fetch: fetchMock.mockReset() });
            current = makeBrowserSubscription();
            browser.getSubscription.mockResolvedValue(current);
            browser.saved.set("/push-rotation", old);
            check.mockResolvedValue({ success: true, data: { owned: false } });
        });

        it("reports it and stays on", async () => {
            fetchMock.mockResolvedValue({ status: 204 });
            expect(await reconcilePushSubscription()).toBe(true);
            expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toEqual({
                oldEndpoint: old,
                subscription: current.toJSON(),
            });
            expect(current.unsubscribe).not.toHaveBeenCalled();
            expect(browser.saved.size).toBe(0);
        });

        it("drops it when the old one was another account's", async () => {
            fetchMock.mockResolvedValue({ status: 404 });
            expect(await reconcilePushSubscription()).toBe(false);
            expect(current.unsubscribe).toHaveBeenCalled();
            expect(browser.saved.size).toBe(0);
        });

        it("keeps everything for later while the server is failing", async () => {
            fetchMock.mockResolvedValue({ status: 500 });
            await expect(reconcilePushSubscription()).rejects.toThrow();
            expect(current.unsubscribe).not.toHaveBeenCalled();
            expect(browser.saved.size).toBe(1);
        });
    });

    it("keeps it when the server cannot say", async () => {
        const current = makeBrowserSubscription();
        browser.getSubscription.mockResolvedValue(current);
        check.mockResolvedValue({ success: false });

        await expect(reconcilePushSubscription()).rejects.toThrow();
        expect(current.unsubscribe).not.toHaveBeenCalled();
    });
});

describe("enablePush", () => {
    it("subscribes visibly with the server's key and registers the result", async () => {
        expect(await enablePush(KEY)).toEqual({ success: true });
        const options = browser.subscribe.mock.calls[0]?.[0];
        expect(options.userVisibleOnly).toBe(true);
        expect(Array.from(options.applicationServerKey)).toEqual([1, 2, 3]);
        expect(subscribe).toHaveBeenCalledWith(
            expect.objectContaining({ endpoint: expect.any(String) }),
        );
    });

    it.each([
        ["Web Locks", () => void installLocks()],
        ["no Web Locks", () => {}],
    ])(
        "is not undone by a check that starts meanwhile, with %s",
        async (_, setUp) => {
            setUp();
            const created = makeBrowserSubscription();
            const rows = new Set<string>();
            browser.subscribe.mockImplementation(async () => {
                browser.getSubscription.mockResolvedValue(created);
                return created;
            });
            // The server is slow to save, which is when a check would see a
            // subscription nobody owns.
            subscribe.mockImplementation(async () => {
                await new Promise((resolve) => setTimeout(resolve, 20));
                rows.add(created.endpoint);
                return { success: true };
            });
            check.mockImplementation(async () => ({
                success: true,
                data: { owned: rows.has(created.endpoint) },
            }));

            const enabling = enablePush(KEY);
            await new Promise((resolve) => setTimeout(resolve, 5));
            expect(await reconcilePushSubscription()).toBe(true);
            await enabling;
            expect(created.unsubscribe).not.toHaveBeenCalled();
        },
    );

    it("uses the lock name the service worker uses", async () => {
        const request = installLocks();
        await enablePush(KEY);
        expect(request).toHaveBeenCalledWith(
            "push-subscription",
            expect.any(Function),
        );
    });

    it("knows a subscription made for another key", async () => {
        expect(await hasOutdatedKey(KEY)).toBe(false);
        browser.getSubscription.mockResolvedValue(
            makeBrowserSubscription([9, 9, 9]),
        );
        expect(await hasOutdatedKey(KEY)).toBe(true);
    });

    it("replaces a subscription made with an older key only", async () => {
        const same = makeBrowserSubscription([1, 2, 3]);
        browser.getSubscription.mockResolvedValue(same);
        await enablePush(KEY);
        expect(same.unsubscribe).not.toHaveBeenCalled();

        const old = makeBrowserSubscription([9, 9, 9]);
        browser.getSubscription.mockResolvedValue(old);
        await enablePush(KEY);
        expect(old.unsubscribe).toHaveBeenCalled();
    });

    it("unsubscribes again when the server refuses or cannot be reached", async () => {
        const created = makeBrowserSubscription();
        browser.subscribe.mockResolvedValue(created);

        subscribe.mockResolvedValueOnce({ success: false, error: "No" });
        expect(await enablePush(KEY)).toEqual({ success: false, error: "No" });
        subscribe.mockRejectedValueOnce(new Error("offline"));
        expect(await enablePush(KEY)).toMatchObject({ success: false });
        expect(created.unsubscribe).toHaveBeenCalledTimes(2);
    });

    it("gives up when no service worker is ever ready", async () => {
        jest.useFakeTimers();
        try {
            browser.container.ready = new Promise(() => {});
            const result = expect(enablePush(KEY)).rejects.toThrow(
                "No service worker",
            );
            await jest.advanceTimersByTimeAsync(10_000);
            await result;
        } finally {
            jest.useRealTimers();
        }
    });
});

describe("when the push service cannot be reached", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    /** Starts turning on; `finish` lets the browser succeed after all. */
    function hangingSubscribe() {
        const created = makeBrowserSubscription();
        let resolve: (value: typeof created) => void = () => undefined;
        browser.subscribe.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            }),
        );
        const enabling = enablePush(KEY);
        const finish = async () => {
            browser.getSubscription.mockResolvedValue(created);
            resolve(created);
            await jest.advanceTimersByTimeAsync(0);
        };
        return { created, enabling, finish };
    }

    it("gives up with a message", async () => {
        const { enabling } = hangingSubscribe();
        await jest.advanceTimersByTimeAsync(20_000);
        expect(await enabling).toEqual({
            success: false,
            error: expect.stringContaining("could not reach"),
        });
        expect(subscribe).not.toHaveBeenCalled();
    });

    it("does not hold up the check in another tab", async () => {
        installLocks();
        hangingSubscribe();
        await jest.advanceTimersByTimeAsync(0);
        expect(await reconcilePushSubscription()).toBe(false);
    });

    it.each([
        [false, 1],
        [true, 0],
    ])(
        "settles a late success the server knows: %s",
        async (owned, unsubscribed) => {
            check.mockResolvedValue({ success: true, data: { owned } });
            const { created, enabling, finish } = hangingSubscribe();
            await jest.advanceTimersByTimeAsync(20_000);
            await enabling;
            await finish();
            expect(created.unsubscribe).toHaveBeenCalledTimes(unsubscribed);
        },
    );
});

describe("disablePush", () => {
    it("unsubscribes the browser even when the server call fails", async () => {
        const current = makeBrowserSubscription();
        browser.getSubscription.mockResolvedValue(current);
        unsubscribe.mockRejectedValue(new Error("offline"));

        await expect(disablePush()).resolves.toBeUndefined();
        expect(current.unsubscribe).toHaveBeenCalled();
        expect(unsubscribe).toHaveBeenCalledWith({
            endpoint: current.endpoint,
        });
    });

    it("has nothing to do when off", async () => {
        await disablePush();
        expect(unsubscribe).not.toHaveBeenCalled();
    });
});

describe("unsubscribeOnSignOut", () => {
    const fetchMock = jest.fn();
    beforeEach(() => {
        fetchMock.mockReset().mockResolvedValue({ ok: true });
        Object.assign(globalThis, { fetch: fetchMock });
    });

    it("unsubscribes, removes the row and closes shown notifications", async () => {
        const current = makeBrowserSubscription();
        browser.getSubscription.mockResolvedValue(current);
        const shown = { close: jest.fn() };
        browser.getNotifications.mockResolvedValue([shown]);

        await unsubscribeOnSignOut();

        expect(current.unsubscribe).toHaveBeenCalled();
        expect(shown.close).toHaveBeenCalled();
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/push/subscription",
            expect.objectContaining({
                method: "DELETE",
                body: JSON.stringify({ endpoint: current.endpoint }),
            }),
        );
    });

    it("closes what is still shown after push was turned off", async () => {
        const shown = { close: jest.fn() };
        browser.getNotifications.mockResolvedValue([shown]);
        await unsubscribeOnSignOut();
        expect(shown.close).toHaveBeenCalled();
    });

    it("sends nothing where push is off or unsupported", async () => {
        await unsubscribeOnSignOut();
        removePushBrowser();
        await unsubscribeOnSignOut();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("never throws", async () => {
        const current = makeBrowserSubscription();
        current.unsubscribe.mockRejectedValue(new Error("no"));
        fetchMock.mockRejectedValue(new Error("offline"));
        browser.getSubscription.mockResolvedValue(current);
        await expect(unsubscribeOnSignOut()).resolves.toBeUndefined();

        browser.getSubscription.mockRejectedValue(new Error("broken"));
        await expect(unsubscribeOnSignOut()).resolves.toBeUndefined();
    });

    it("does not hold sign-out up when the browser hangs", async () => {
        jest.useFakeTimers();
        try {
            browser.getSubscription.mockReturnValue(new Promise(() => {}));
            const done = unsubscribeOnSignOut();
            await jest.advanceTimersByTimeAsync(3_000);
            await expect(done).resolves.toBeUndefined();
        } finally {
            jest.useRealTimers();
        }
    });
});
