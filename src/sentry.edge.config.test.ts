import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";

import { SpanKind, trace } from "@opentelemetry/api";
import { captureException, flush, startSpan } from "@sentry/nextjs";

import { envelopes, findLeaks, SECRET_URLS } from "@/test/sentry-envelopes";

// Jest resolves the package to its Node build; this is the one Next bundles
// for the edge runtime.
jest.mock("@sentry/nextjs", () =>
    jest
        .requireActual("@/test/sentry-envelopes")
        .recordingSdk(
            jest.requireActual(
                join(
                    process.cwd(),
                    "node_modules/@sentry/nextjs/build/cjs/edge/index.js",
                ),
            ),
        ),
);

beforeAll(async () => {
    // A global in the edge runtime
    Object.assign(globalThis, { AsyncLocalStorage });
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE = "1";
    await import("@/sentry.edge.config");
});

it("sends no secret in spans, trace headers or errors", async () => {
    for (const url of Object.values(SECRET_URLS)) {
        trace.getTracer("next.js").startActiveSpan(
            `middleware GET ${url}`,
            {
                kind: SpanKind.SERVER,
                attributes: {
                    "next.span_type": "Middleware.execute",
                    "http.method": "GET",
                    "http.target": url,
                },
            },
            (span) => span.end(),
        );
        startSpan({ name: `GET ${url}` }, () => {
            captureException(new Error(`failed: ${url}`));
        });
    }
    await flush(2000);

    expect(findLeaks()).toEqual([]);
    const text = envelopes.join("\n");
    expect(text).toContain("vercel-edge");
    expect(text).toMatch(/"type":"(span|transaction)"/);
    expect(text).toContain("/invite/[token]");
});
