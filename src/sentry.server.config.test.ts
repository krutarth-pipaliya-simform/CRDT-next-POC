import { get } from "node:http";

import { SpanKind, trace } from "@opentelemetry/api";
import {
    captureException,
    flush,
    getTraceData,
    setContext,
    startSpan,
} from "@sentry/nextjs";

import {
    envelopes,
    findLeaks,
    SECRET_URLS,
    SECRETS,
} from "@/test/sentry-envelopes";

jest.mock("@sentry/nextjs", () =>
    jest
        .requireActual("@/test/sentry-envelopes")
        .recordingSdk(jest.requireActual("@sentry/nextjs")),
);

beforeAll(async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE = "1";
    await import("@/sentry.server.config");
});
beforeEach(() => {
    envelopes.length = 0;
});

/** A request that is refused at once; the SDK still records its URL. */
function request(path: string): Promise<void> {
    return new Promise((resolve) => {
        get({ host: "127.0.0.1", port: 9, path }).on("error", () => resolve());
    });
}

it("sends spans, and no secret in any of them", async () => {
    // The span Next opens for an incoming request
    for (const url of Object.values(SECRET_URLS)) {
        await trace.getTracer("next.js").startActiveSpan(
            `GET ${url}`,
            {
                kind: SpanKind.SERVER,
                attributes: {
                    "next.span_type": "BaseServer.handleRequest",
                    "http.method": "GET",
                    "http.target": url,
                },
            },
            async (span) => {
                await request(url);
                span.end();
            },
        );
        await startSpan(
            {
                name: `GET ${url}`,
                attributes: { "url.query": url.split("?")[1] },
            },
            () => request(url),
        );
    }
    await flush(2000);

    expect(findLeaks()).toEqual([]);
    const text = envelopes.join("\n");
    expect(text).toContain("http.client");
    expect(text).toContain("/invite/[token]");
});

it("keeps secrets out of the trace header and out of what is propagated", async () => {
    let baggage: string | undefined;
    startSpan({ name: `GET ${SECRET_URLS.invite}` }, () => {
        baggage = getTraceData().baggage;
        captureException(new Error("x"));
    });
    await flush(2000);

    const headers = envelopes.map((body) => JSON.parse(body.split("\n")[0]));
    const names = headers.flatMap(({ trace: t }) => t?.transaction ?? []);
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names)).toEqual(new Set(["GET /invite/[token]"]));
    expect(baggage).toContain("sentry-transaction=");
    expect(baggage).not.toContain(SECRETS.invite);
});

it("keeps secrets out of errors, their context and breadcrumbs", async () => {
    setContext("request", { request_path: SECRET_URLS.invite });
    setContext("invitation", { token: SECRETS.invite, status: 404 });
    for (const url of Object.values(SECRET_URLS)) await request(url);
    captureException(new Error(`550 ${SECRETS.email}@corp.io rejected`), {
        extra: { body: JSON.stringify({ code: SECRETS.oauth }), code: "P2002" },
    });
    await flush(2000);

    expect(envelopes.join("\n")).toContain('"breadcrumbs"');
    expect(envelopes.join("\n")).toContain('"code":"P2002"');
    expect(envelopes.join("\n")).toContain('"status":404');
    expect(findLeaks()).toEqual([]);
});
