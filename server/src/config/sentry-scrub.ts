// COPY of `src/lib/sentry-scrub.ts` in the app; only this note and the SDK's
// name differ. `server/` is built from its own folder and cannot import the
// app's code. Change both: `src/features/collab/collab-sentry.test.ts` fails
// when they drift apart.
import type { init } from "@sentry/node";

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
 * - `?token=` on `/reset-password` and `/verify-email` resets a password or,
 *   together with the password, verifies an account.
 * - A Web Push endpoint (`https://fcm.googleapis.com/fcm/send/<id>`) is all
 *   it takes to address someone's browser.
 *
 * Secrets also travel as fields: `{ token: "…" }` in an event's context or
 * extras, or the same as JSON inside a message or a URL. Those are found by the
 * name of the field; see `SENSITIVE_NAME`.
 *
 * Error messages can also carry email addresses (a mail server's "recipient
 * rejected" reply quotes the address). Every string in anything sent goes
 * through `scrubText` before it leaves the process.
 */

type InitOptions = NonNullable<Parameters<typeof init>[0]>;
type Integration = Extract<
    NonNullable<InitOptions["integrations"]>,
    unknown[]
>[number];

/** `char` percent-encoded any number of times: `%2F`, `%252F`, `%25252F`… */
const encoded = (hex: string) => `%(?:25)*(?:${hex})`;

/**
 * Names whose value is a secret, also as the end of a longer name
 * (`resetToken`, `x-api-key`). A plain `code` is not here, because it is an
 * OAuth code in some places and an error code in others; see `ERROR_CODE`.
 */
const SENSITIVE_NAME =
    "(?:tokens?|secrets?|tickets?|cookies?|jwt|otp|authorization|passphrase" +
    "|passw(?:or)?d|pwd|(?:token|passw(?:or)?d)[_-]?hash|session[_-]?id" +
    "|(?:api|private|secret|access)[_-]?keys?" +
    "|(?:auth|authorization|oauth|invite|verification|reset)[_-]?code)";
const SENSITIVE_KEY = new RegExp(`${SENSITIVE_NAME}$`, "i");

/**
 * What a `code` field may keep: a short number (404, "23505"), five characters
 * as in a SQL state or Prisma code ("42P01", "P2002"), a constant such as
 * `ERR_HTTP2_STREAM_ERROR`, or words without digits (`resource_missing`).
 * OAuth codes are long and mix letters and digits.
 */
const ERROR_CODE =
    /^(?:\d{1,5}|[0-9A-Z]{5}|[A-Z]{1,30}(?:_[A-Z0-9]{1,20}){1,8}|[A-Za-z]{1,30}(?:[_./-][A-Za-z]{1,30}){0,8})$/;
/** Stricter in a URL, where `code` is normally an OAuth code. */
const URL_ERROR_CODE = /^(?:\d{1,5}|P\d{4})$/;

// The patterns below run on text anyone can send, so none may backtrack far:
// every repeat is bounded, or cannot match the same text in two ways.
const INVITE_PATH = new RegExp(
    `((?:/|${encoded("2F")})invite(?:/|${encoded("2F")}))` +
        `(?:(?!${encoded("2[0236F7]|3[CEF]")})[^/?#&\\s"'<>])+`,
    "gi",
);
const PUSH_ENDPOINT =
    /(https:\/\/(?:fcm\.googleapis\.com|[\w.-]+\.(?:push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\/)[^\s"'<>]+/gi;
// The private file store: which one it is, and the name of the file in it.
const BLOB_ADDRESS =
    /\b[\w-]{1,64}(\.private\.blob\.vercel-storage\.com)(?:\/[^\s"'<>]*)?/gi;
// Also in a fragment (`#access_token=`), and without its `?`, as in the
// `url.query` attribute.
const SECRET_QUERY = new RegExp(
    `((?:^|[?&#]|${encoded("3F|26|23")})` +
        `(?:[\\w.-]{0,40}${SENSITIVE_NAME}|(code))(?:=|${encoded("3D")}))` +
        `((?:(?!${encoded("26|23")})[^&#\\s"'<>])+)`,
    "gi",
);
const ESCAPE = `(?:\\\\|${encoded("5C")})`;
const QUOTE = `(?:["']|${encoded("22|27")})`;
const SPACE = `(?:\\s|\\+|${encoded("20")}){0,10}`;
const COLON = `${SPACE}(?::|${encoded("3A")})${SPACE}`;
/**
 * `"token":"…"` and `token: '…'`, with quotes that may be escaped (JSON in
 * JSON) or percent-encoded. The value runs to the next quote written like its
 * opening one, or to the end of a text that was cut short.
 */
const SECRET_FIELD = new RegExp(
    `((?:(unexpected )?${SENSITIVE_NAME}|(?:\\b|${encoded("22|27")})(code))` +
        `(?:${ESCAPE}{0,15}${QUOTE})?${COLON})` +
        `(${ESCAPE}{0,15}${QUOTE})` +
        `((?:(?!\\4)(?:${ESCAPE}+${QUOTE}?|[^\\\\]))+)`,
    "gi",
);
/**
 * `"token":123` and `"tokens":[…]` in JSON that is part of a longer text, up to
 * the first `]`. Values without quotes elsewhere (`token: abc`) and objects
 * (`"token":{…}`) are not recognised there.
 */
const SECRET_JSON_VALUE = new RegExp(
    `(${SENSITIVE_NAME})(${ESCAPE}{0,15}${QUOTE}${COLON})` +
        `(?:-?\\d+|(?:\\[|${encoded("5B")})(?:(?!${encoded("5D")})[^\\]])+` +
        `(?:\\]|${encoded("5D")})?)`,
    "gi",
);
// With a digit near its start or 20 characters, so not "Bearer authentication".
const BEARER =
    /\b(Bearer(?:\s|\+|%20){1,10})(?=[\w.~+/=-]{20}|[a-z._~+/=-]{0,20}\d)[\w.~+/=-]+/gi;
// Bounded to the lengths an address can have: without a limit, the time to scan
// one long unbroken word (anyone can request such a URL) grows with its square.
const EMAIL =
    /[A-Za-z0-9._%+-]{1,64}(?:@|%(?:25)*40)[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/gi;

const FILTERED = "[Filtered]";

/** Objects nested deeper than this are dropped rather than walked. */
const MAX_DEPTH = 12;

export function scrubText(text: string): string {
    return scrubString(text, 0);
}

function scrubString(text: string, depth: number): string {
    const scrubbed = (scrubJson(text, depth) ?? scrubFields(text))
        .replace(INVITE_PATH, "$1[token]")
        .replace(PUSH_ENDPOINT, "$1[endpoint]")
        .replace(BLOB_ADDRESS, "[store]$1")
        .replace(SECRET_QUERY, (match, start: string, code: string, value) =>
            code && URL_ERROR_CODE.test(value) ? match : start + FILTERED,
        )
        .replace(BEARER, `$1${FILTERED}`);
    // The slowest pattern by far on long text, such as an inlined image.
    return /@|%(?:25)*40/.test(scrubbed)
        ? scrubbed.replace(EMAIL, "[email]")
        : scrubbed;
}

/** Filters sensitive fields in text that is not JSON as a whole. */
function scrubFields(text: string): string {
    return text
        .replace(
            SECRET_FIELD,
            (match, start: string, unexpected, code, quote: string, value) =>
                (code && ERROR_CODE.test(value)) ||
                // A parser's "Unexpected token: 'export'" names no secret.
                (unexpected && /^\D{1,20}$/.test(value))
                    ? match
                    : start + quote + FILTERED,
        )
        .replace(SECRET_JSON_VALUE, (match, name: string, colon: string) =>
            isCount(name, match.slice(name.length + colon.length))
                ? match
                : name + colon + FILTERED,
        );
}

/** A plural with a number is a count, such as `input_tokens`. */
function isCount(name: string, value: unknown): boolean {
    return /s$/i.test(name) && /^-?[\d.]+$/.test(String(value));
}

/**
 * A text that is JSON as a whole is scrubbed as data, which also covers objects
 * under a sensitive key. Unchanged when it holds no secret; undefined when it
 * is not JSON.
 */
function scrubJson(text: string, depth: number): string | undefined {
    if (depth >= MAX_DEPTH || !/^\s*[[{]/.test(text)) return undefined;
    try {
        const data: unknown = JSON.parse(text);
        const scrubbed = JSON.stringify(scrubValue(data, depth + 1));
        return scrubbed === JSON.stringify(data) ? text : scrubbed;
    } catch {
        return undefined;
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/** Replaces every string and number in what a sensitive key holds. */
function filterValue(value: unknown, depth: number): unknown {
    if (typeof value === "number") return FILTERED;
    if (typeof value === "string") return value && FILTERED;
    if (depth > MAX_DEPTH) return undefined;
    if (Array.isArray(value)) {
        return value.map((item) => filterValue(item, depth + 1));
    }
    if (isPlainObject(value)) {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                key,
                filterValue(item, depth + 1),
            ]),
        );
    }
    return value;
}

/** Scrubs `value` by the name it is stored under, then by what it holds. */
function scrubField(key: string, value: unknown, depth: number): unknown {
    const sensitive = SENSITIVE_KEY.test(key);
    if (!sensitive && key.toLowerCase() !== "code") {
        return scrubValue(value, depth);
    }
    // A span attribute is `{ value, type }` and is refused without its type.
    if (
        depth <= MAX_DEPTH &&
        isPlainObject(value) &&
        "value" in value &&
        "type" in value
    ) {
        const inner = scrubField(key, value.value, depth + 1);
        // A number becomes a string; a list stays an "array".
        const type =
            typeof inner === typeof value.value ? value.type : typeof inner;
        return { ...value, value: inner, type };
    }
    if (sensitive) {
        return typeof value === "number" && isCount(key, value)
            ? value
            : filterValue(value, depth);
    }
    return typeof value === "string" && value && !ERROR_CODE.test(value)
        ? FILTERED
        : scrubValue(value, depth);
}

function scrubValue(value: unknown, depth: number): unknown {
    if (typeof value === "string") return scrubString(value, depth);
    if (depth > MAX_DEPTH) return undefined;
    if (Array.isArray(value)) {
        return value.map((item) => scrubValue(item, depth + 1));
    }
    if (isPlainObject(value)) {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = scrubField(key, item, depth + 1);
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
        // Objects were already walked, innermost first, unless their own key is
        // sensitive.
        (key, value: unknown) =>
            typeof value === "string" || SENSITIVE_KEY.test(key)
                ? scrubField(key, value, 0)
                : value,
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
