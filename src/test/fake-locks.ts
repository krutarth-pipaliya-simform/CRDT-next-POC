type Callback = (lock: object | null) => Promise<void> | undefined;

const held = new Set<string>();
let isRefusing = false;

async function request(
    name: string,
    _options: { ifAvailable: true },
    callback: Callback,
): Promise<void> {
    if (isRefusing) throw new DOMException("refused", "SecurityError");
    if (held.has(name)) {
        await callback(null);
        return;
    }
    held.add(name);
    try {
        await callback({ name });
    } finally {
        held.delete(name);
    }
}

/** Web Locks with `ifAvailable`, which jsdom does not have. */
export const fakeLocks = {
    install(): void {
        held.clear();
        isRefusing = false;
        Object.defineProperty(navigator, "locks", {
            configurable: true,
            value: { request },
        });
    },
    uninstall(): void {
        Reflect.deleteProperty(navigator, "locks");
    },
    refuse(): void {
        isRefusing = true;
    },
    held,
};
