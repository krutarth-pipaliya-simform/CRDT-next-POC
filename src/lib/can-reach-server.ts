export const PING_URL = "/api/ping";
const PING_TIMEOUT_MS = 5_000;

/**
 * Whether this app's server answers this signed-in user right now. Anything
 * else is a no: offline, a timeout, a server error, or an expired session
 * (whose redirect to /login is not followed).
 */
export async function canReachServer(): Promise<boolean> {
    if (!navigator.onLine) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
    try {
        const response = await fetch(PING_URL, {
            cache: "no-store",
            redirect: "manual",
            signal: controller.signal,
        });
        return response.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}
