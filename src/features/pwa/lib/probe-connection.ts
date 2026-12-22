const PROBE_TIMEOUT_MS = 5000;

/**
 * Whether the app's server really answers. `navigator.onLine` only says that
 * there is some network; behind a captive portal or on a dying connection a
 * router refresh would fail, and Next.js then reloads the whole page.
 */
export async function probeConnection(): Promise<boolean> {
    try {
        const response = await fetch("/manifest.webmanifest", {
            method: "HEAD",
            cache: "no-store",
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        const type = response.headers.get("content-type") ?? "";
        return response.ok && type.includes("manifest+json");
    } catch {
        return false;
    }
}
