/**
 * How many pages of one browser may hold a live stream at the same time. Over
 * HTTP/1.1 a browser opens six connections per site, shared by all its tabs,
 * and a stream keeps one for as long as it is open; two are left for
 * everything else.
 */
export const LIVE_SLOTS = 4;

/**
 * Takes one of the browser's stream slots and returns how to give it back, or
 * null when all are taken. A slot is a Web Lock: the browser frees it when the
 * page closes, navigates or crashes, so no page has to keep count for others.
 *
 * Web Locks exist only on HTTPS and localhost; without them nothing is capped.
 */
export async function takeLiveSlot(): Promise<(() => void) | null> {
    if (typeof navigator === "undefined" || !navigator.locks) return () => {};
    for (let slot = 0; slot < LIVE_SLOTS; slot += 1) {
        const release = await tryLock(`live-stream-${slot}`);
        if (release) return release;
    }
    return null;
}

function tryLock(name: string): Promise<(() => void) | null> {
    return new Promise((resolve) => {
        navigator.locks
            .request(name, { ifAvailable: true }, (lock) => {
                if (!lock) {
                    resolve(null);
                    return;
                }
                // Held until the returned promise settles.
                return new Promise<void>((release) => resolve(release));
            })
            .catch(() => resolve(null));
    });
}
