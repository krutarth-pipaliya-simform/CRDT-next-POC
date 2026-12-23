import type { init } from "@sentry/nextjs";

/**
 * Removes secrets and personal data from everything sent to Sentry.
 *
 * `dataCollection` stops the SDK from attaching cookies, headers and query
 * strings, but URLs still reach events in other places: the request URL and
 * transaction name, span attributes such as `url.full`, navigation and fetch
 * breadcrumbs, and the `request_path` context. Some of those URLs are secrets:
 *
 * - `/invite/<token>` works like a password: anyone signed in who has it can
 *   join the workspace.
 * - `?token=` on `/reset-password` and `/verify-email` resets a password or
 *   verifies an account.
 * - A Web Push endpoint (`https://fcm.googleapis.com/fcm/send/<id>`) is all
 *   it takes to address someone's browser.
 *
 * Error messages can also carry email addresses (a mail server's "recipient
 * rejected" reply quotes the address). Every string in anything sent goes
 * through `scrubText` before it leaves the process.
 */

type InitOptions = Parameters<typeof init>[0];
type Integration = Extract<
    NonNullable<InitOptions["integrations"]>,
    unknown[]
>[number];

// Each also matches percent-encoded, as in `/login?callbackUrl=%2Finvite%2F…`,
// and a query also without its `?`, as in the `url.query` attribute.
const INVITE_PATH = /((?:\/|%2F)invite(?:\/|%2F))[^/?#&%\s"'<>]+/gi;
const TOKEN_QUERY =
    /((?:^|[?&]|%3F|%26)(?:token|code)(?:=|%3D))(?:(?!%26)[^&#\s"'<>])+/gi;
const PUSH_ENDPOINT =
    /(https:\/\/(?:fcm\.googleapis\.com|[\w.-]+\.(?:push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\/)[^\s"'<>]+/gi;
// Bounded to the lengths an address can have: without a limit, the time to scan
// one long unbroken word (anyone can request such a URL) grows with its square.
const EMAIL =
    /[A-Za-z0-9._%+-]{1,64}(?:@|%40)[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/gi;

/** Objects nested deeper than this are dropped rather than walked. */
const MAX_DEPTH = 12;

export function scrubText(text: string): string {
    const scrubbed = text
        .replace(INVITE_PATH, "$1[token]")
        .replace(PUSH_ENDPOINT, "$1[endpoint]")
        .replace(TOKEN_QUERY, "$1[Filtered]");
    // The slowest pattern by far on long text, such as an inlined image.
    return /@|%40/.test(scrubbed)
        ? scrubbed.replace(EMAIL, "[email]")
        : scrubbed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function scrubValue(value: unknown, depth: number): unknown {
    if (typeof value === "string") return scrubText(value);
    if (depth > MAX_DEPTH) return undefined;
    if (Array.isArray(value)) {
        return value.map((item) => scrubValue(item, depth + 1));
    }
    if (isPlainObject(value)) {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = scrubValue(item, depth + 1);
        }
        return result;
    }
    // Numbers, booleans and class instances (Dates, Errors) pass unchanged.
    return value;
}

/** Returns a scrubbed copy of a Sentry event, breadcrumb or envelope part. */
export function scrubSentryData<T>(data: T): T {
    return scrubValue(data, 0) as T;
}

type Client = Parameters<NonNullable<Integration["setup"]>>[0];
type Transport = NonNullable<ReturnType<Client["getTransport"]>>;
type Envelope = Parameters<Transport["send"]>[0];

/**
 * Longer recordings (in characters) are dropped: scrubbing happens on the
 * page's main thread, and hosts such as Vercel refuse larger request bodies.
 */
const MAX_RECORDING_LENGTH = 4_000_000;

/**
 * A replay recording: a line of JSON headers, then a JSON array of what
 * happened on the page, including its address and the target of every link.
 * Parsed rather than scrubbed as text, which could break its escaped quotes.
 */
function scrubRecording(recording: unknown): string {
    if (typeof recording !== "string") {
        throw new Error("Compressed: set `useCompression: false` for replay");
    }
    if (recording.length > MAX_RECORDING_LENGTH) {
        throw new Error("Too large to scrub without freezing the page");
    }
    const split = recording.indexOf("\n");
    const events: unknown = JSON.parse(
        recording.slice(split + 1),
        (_, value: unknown) =>
            typeof value === "string" ? scrubText(value) : value,
    );
    return `${recording.slice(0, split)}\n${JSON.stringify(events)}`;
}

/**
 * Session Replay hands its envelopes straight to the transport, past
 * `beforeEnvelope` and the `beforeSend*` options, and its own
 * `beforeAddRecordingEvent` does not see the recorded page. So they are
 * scrubbed here; one that cannot be is dropped, never sent as it is.
 */
function scrubReplaysOf(transport: Transport): void {
    const send = transport.send.bind(transport);
    transport.send = (envelope: Envelope) => {
        try {
            for (const item of envelope[1]) {
                if (item[0].type === "replay_event") {
                    item[1] = scrubSentryData(item[1]);
                } else if (item[0].type === "replay_recording") {
                    const recording = scrubRecording(item[1]);
                    item[1] = recording;
                    item[0].length = new TextEncoder().encode(recording).length;
                }
            }
        } catch (error) {
            console.error("Dropped a session replay:", error);
            return Promise.resolve({});
        }
        return send(envelope);
    };
}

/**
 * Scrubs every envelope just before the transport gets it, whatever it holds.
 * The `beforeSend*` options are not enough for spans: which of them the SDK
 * calls depends on `traceLifecycle` (since v11 `beforeSendTransaction` is
 * ignored by default), and none sees the trace header, which names the root
 * span. Session replays take another way out; see `scrubReplaysOf`. Must be in
 * the `integrations` of every `Sentry.init`.
 */
export const sentryScrubIntegration: Integration = {
    name: "Scrub",
    setup(client) {
        const transport = client.getTransport();
        if (transport) scrubReplaysOf(transport);

        client.on("beforeEnvelope", (envelope) => {
            const [headers, items] = envelope;
            // Not the whole header: its `dsn` looks like an email address,
            // and the tunnel needs it as it is.
            if ("trace" in headers) {
                headers.trace = scrubSentryData(headers.trace);
            }
            for (const item of items) item[1] = scrubSentryData(item[1]);
        });
        // The same root span name is also passed on to other services in the
        // `baggage` header of outgoing requests.
        client.on("createDsc", (dsc) => {
            if (dsc.transaction) dsc.transaction = scrubText(dsc.transaction);
        });
    },
};

/** Spread into every `Sentry.init` (browser, Node and edge). */
export const SENTRY_SCRUB_HOOKS = {
    beforeSend: scrubSentryData,
    beforeBreadcrumb: scrubSentryData,
};
