/**
 * True when a state-changing request came from a page or service worker of
 * this app. Server Actions get this check from Next; a route handler that
 * relies on the session cookie has to make it itself (CSRF).
 *
 * Browsers always send `Origin` on a POST and pages cannot forge it or add
 * `X-Forwarded-Host` to a cross-site request, so a missing or foreign origin
 * is refused.
 */
export function isSameOriginRequest(request: Request): boolean {
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin") return false;

    const origin = request.headers.get("origin");
    if (!origin || !URL.canParse(origin)) return false;
    const { host, origin: normalizedOrigin } = new URL(origin);

    const appUrl = process.env.APP_URL;
    if (
        appUrl &&
        URL.canParse(appUrl) &&
        new URL(appUrl).origin === normalizedOrigin
    ) {
        return true;
    }

    // Behind a proxy the app's own host is the first forwarded one.
    const forwardedHost = request.headers
        .get("x-forwarded-host")
        ?.split(",")[0]
        ?.trim();
    return host === (forwardedHost || request.headers.get("host"));
}
