/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://app.example.com/invite/INVITEsecret0123456789"}
 */
import { captureException, flush, startSpan } from "@sentry/nextjs";

import { envelopes, findLeaks, SECRET_URLS } from "@/test/sentry-envelopes";

// In jsdom this is the package's browser build.
jest.mock("@sentry/nextjs", () =>
    jest
        .requireActual("@/test/sentry-envelopes")
        .recordingSdk(jest.requireActual("@sentry/nextjs")),
);

// Web vitals ask for these; jsdom has none.
Object.assign(performance, { getEntriesByType: () => [] });

it("sends no secret in page-load or navigation spans, trace headers or errors", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE = "1";
    // The page load is on an invite link (the address above)
    const { onRouterTransitionStart } =
        await import("@/instrumentation-client");

    for (const url of Object.values(SECRET_URLS)) {
        onRouterTransitionStart(url, "push");
        window.history.pushState(null, "", url);
        startSpan({ name: `GET ${url}`, op: "http.client" }, () => undefined);
        captureException(new Error(`failed: ${url}`));
    }
    onRouterTransitionStart("/dashboard", "push");
    await flush(2000);

    const text = envelopes.join("\n");
    expect(text).toContain("sentry.javascript.nextjs");
    expect(text).toContain("pageload");
    expect(text).toContain("navigation");
    expect(text).toContain("/invite/[token]");
    // Looks like an email address, but the tunnel cannot forward without it.
    expect(text).toContain('"dsn":"https://key@o1.ingest.sentry.io/1"');
    expect(findLeaks()).toEqual([]);
});
