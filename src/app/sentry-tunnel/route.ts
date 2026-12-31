import { createSentryTunnelRoute } from "@sentry/nextjs/tunnel";

import { scrubText } from "@/lib/sentry-scrub";

/**
 * Forwards browser Sentry envelopes that are posted to `/monitoring` (the
 * `tunnelRoute` in `next.config.ts`; the Sentry build plugin rewrites it here
 * because this file exists).
 *
 * Without this handler the tunnel is a plain rewrite that copies every request
 * header to Sentry, including the HttpOnly session cookie, and relays to any
 * Sentry project named in the query string. This handler forwards only the
 * envelope body and a few client headers, and only for this app's own DSNs.
 */
const allowedDsns = [
    process.env.NEXT_PUBLIC_SENTRY_DSN,
    process.env.SENTRY_DSN,
].filter((dsn): dsn is string => typeof dsn === "string" && dsn.trim() !== "");

const tunnel = createSentryTunnelRoute({ allowedDsns });

export async function POST(request: Request): Promise<Response> {
    // The forwarded `Referer` is the page the browser is on, which can be an
    // invite link or a reset-password URL.
    const referer = request.headers.get("referer");
    if (!referer) return tunnel.POST(request);

    const headers = new Headers(request.headers);
    headers.set("referer", scrubText(referer));
    // Built from its parts: in production Next.js hands over a wrapped request,
    // and `new Request(request)` throws on it.
    return tunnel.POST(
        new Request(request.url, {
            method: "POST",
            headers,
            body: await request.arrayBuffer(),
        }),
    );
}
