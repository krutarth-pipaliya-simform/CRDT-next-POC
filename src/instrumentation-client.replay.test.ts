/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://app.example.com/invite/INVITEsecret0123456789"}
 */
import { TextEncoder } from "node:util";

import { getReplay } from "@sentry/nextjs";

import { envelopes, findLeaks, SECRET_URLS } from "@/test/sentry-envelopes";

// In jsdom this is the package's browser build.
jest.mock("@sentry/nextjs", () =>
    jest
        .requireActual("@/test/sentry-envelopes")
        .recordingSdk(jest.requireActual("@sentry/nextjs")),
);

// jsdom has none of these.
Object.assign(performance, { getEntriesByType: () => [] });
Object.assign(globalThis, { TextEncoder });
// Replay does not start under plain Node; this is the exception it makes.
Object.assign(process, { type: "renderer" });

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("sends no secret in a session replay", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_SENTRY_REPLAY = "true";
    // Recorded with the page: addresses in links, next to a quote to escape.
    document.body.innerHTML = Object.values(SECRET_URLS)
        .map((url) => `<a href="${url}" data-x='say "hi"'>link</a>`)
        .join("");
    await import("@/instrumentation-client");
    await wait(300);

    for (const url of Object.values(SECRET_URLS)) {
        window.history.pushState(null, "", url);
    }
    // Visits under five seconds are not sent; this one now looks longer.
    const now = Date.now;
    jest.spyOn(Date, "now").mockImplementation(() => now() + 6000);
    // What an error triggers in a browser.
    await getReplay()?.flush();

    const replay = envelopes.find((body) => body.includes("replay_recording"));
    expect(replay).toBeDefined();
    const lines = String(replay).split("\n");
    const at = lines.findIndex((line) => line.includes('"replay_recording"'));
    const events = JSON.parse(lines[at + 2]);
    // The page snapshot is there and intact, with its links cleaned.
    expect(events.map(({ type }: { type: number }) => type)).toContain(2);
    expect(JSON.stringify(events)).toContain("/invite/[token]");
    expect(JSON.stringify(events)).toContain('say \\"hi\\"');
    expect(JSON.parse(lines[at]).length).toBe(
        Buffer.byteLength(`${lines[at + 1]}\n${lines[at + 2]}`),
    );
    expect(findLeaks()).toEqual([]);
});
