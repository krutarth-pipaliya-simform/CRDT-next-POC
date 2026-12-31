/**
 * jsdom has no service workers or push. These put the few members the push
 * client uses on `navigator` and `window`, and take them off again.
 */
export function makeBrowserSubscription(key: number[] = [1, 2, 3]) {
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    return {
        endpoint,
        options: { applicationServerKey: new Uint8Array(key).buffer },
        unsubscribe: jest.fn().mockResolvedValue(true),
        toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    };
}

export function installPushBrowser() {
    const getSubscription = jest.fn().mockResolvedValue(null);
    const subscribe = jest.fn().mockResolvedValue(makeBrowserSubscription());
    const getNotifications = jest.fn().mockResolvedValue([]);
    const registration = {
        pushManager: { getSubscription, subscribe },
        getNotifications,
    };
    const container: {
        ready: Promise<unknown>;
        getRegistration: jest.Mock;
    } = {
        ready: Promise.resolve(registration),
        getRegistration: jest.fn().mockResolvedValue(registration),
    };
    const notification = {
        permission: "default",
        requestPermission: jest.fn().mockResolvedValue("granted"),
    };

    Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: container,
    });
    const saved = new Map<string, string>();
    const cache = {
        match: async (key: string) => {
            const value = saved.get(key);
            return value === undefined
                ? undefined
                : { text: async () => value };
        },
        delete: async (key: string) => saved.delete(key),
    };
    Object.defineProperty(window, "caches", {
        configurable: true,
        value: { open: async () => cache },
    });
    // jsdom has no AbortSignal.timeout
    Object.assign(AbortSignal, { timeout: () => undefined });
    Object.assign(window, {
        PushManager: class {},
        Notification: notification,
    });

    return {
        container,
        getNotifications,
        getSubscription,
        notification,
        /** What the service worker saved, by cache key. */
        saved,
        subscribe,
    };
}

/** Web Locks for one name: requests run one after another. */
export function installLocks() {
    let last: Promise<unknown> = Promise.resolve();
    const request = jest.fn((_: string, run: () => Promise<unknown>) => {
        const result = last.then(run);
        last = result.catch(() => undefined);
        return result;
    });
    Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: { request },
    });
    return request;
}

export function removePushBrowser(): void {
    Reflect.deleteProperty(navigator, "locks");
    Reflect.deleteProperty(window, "caches");
    Reflect.deleteProperty(navigator, "serviceWorker");
    Reflect.deleteProperty(window, "PushManager");
    Reflect.deleteProperty(window, "Notification");
}
