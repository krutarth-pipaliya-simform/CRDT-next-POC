import type { init } from "@sentry/nextjs";

/**
 * Prisma's validation errors print the arguments of the call they refuse, so
 * chat text or an email address would reach the logs and Sentry:
 *
 *     Invalid `prisma.message.create()` invocation:
 *
 *     { data: { body: "the message", … } }
 *
 *     Argument `authorId` is missing.
 *
 * Here everything after the call is cut out, except that closing line. The
 * values can hold any text, stack frames included: only the very last line of a
 * whole message is Prisma's own. By text, not by class, because Sentry also
 * gets these messages as breadcrumbs.
 */
const INVOCATION = /(Invalid `[^`]{1,500}\(\)` invocation)([^]*)$/;

/**
 * Prisma's other errors, such as a lost connection. Under `next dev` they quote
 * the source around the call, which looks like arguments but holds no values.
 */
const OTHER_PRISMA_ERROR = /^PrismaClient(?!Validation)/;

/** What the closing line looks like. A text cut short has none. */
const REASON = /^(?:Argument|Unknown \w+|Invalid value for argument) `/;

function removeFromText(text: string): string {
    return text.replace(INVOCATION, (match, call: string, details: string) => {
        // Without arguments it is another error, such as a lost connection.
        if (!details.includes("{")) return match;

        const lastLine = details.trimEnd().split("\n").at(-1) ?? "";
        if (!REASON.test(lastLine)) return call;
        // Names are in backticks. One that is not a name came from the call.
        const reason = lastLine.replace(/`[^`]*`?/g, (name) =>
            /^`[\w.]{1,60}`$/.test(name) ? name : "`…`",
        );
        return `${call}: ${reason}`;
    });
}

/**
 * Cuts the values out of an error and its causes. Changes the errors
 * themselves, so whoever logs them next is covered as well.
 */
export function removeQueryValues(error: unknown): void {
    let current = error;
    for (let i = 0; current instanceof Error && i < 10; i += 1) {
        const { message, stack = "" } = current;
        const clean = OTHER_PRISMA_ERROR.test(current.name)
            ? message
            : removeFromText(message);
        if (clean !== message) {
            const messageAt = stack.indexOf(message);
            const frames =
                messageAt < 0 ? "" : stack.slice(messageAt + message.length);
            current.message = clean;
            current.stack = `${current.name}: ${clean}${frames}`;
        }
        current = current.cause;
    }
}

interface CapturedException {
    value: string;
    stacktrace: { frames: { filename?: string; function?: string }[] };
}

function isCapturedException(value: object): value is CapturedException {
    return (
        "value" in value &&
        typeof value.value === "string" &&
        "stacktrace" in value &&
        typeof value.stacktrace === "object" &&
        value.stacktrace !== null &&
        "frames" in value.stacktrace &&
        Array.isArray(value.stacktrace.frames)
    );
}

/**
 * The SDK reads the frames from `error.stack`, which starts with the message,
 * so text in a value such as "at noon (room 1:2:3)" became a frame.
 */
function withoutFalseFrames(exception: CapturedException): CapturedException {
    const { value, stacktrace } = exception;
    if (removeFromText(value) === value) return exception;
    const lines = value.split("\n").filter((line) => /\bat /.test(line));
    const frames = stacktrace.frames.filter(
        (frame) =>
            !lines.some(
                (line) =>
                    (frame.filename && line.includes(frame.filename)) ||
                    (frame.function && line.includes(frame.function)),
            ),
    );
    return { ...exception, stacktrace: { ...stacktrace, frames } };
}

function removeFromData(value: unknown, depth = 0): unknown {
    if (typeof value === "string") return removeFromText(value);
    if (typeof value !== "object" || value === null || depth > 20) return value;
    if (Array.isArray(value)) {
        return value.map((item) => removeFromData(item, depth + 1));
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) return value;
    const data = isCapturedException(value) ? withoutFalseFrames(value) : value;
    return Object.fromEntries(
        Object.entries(data).map(([key, item]) => [
            key,
            removeFromData(item, depth + 1),
        ]),
    );
}

type Integration = Extract<
    NonNullable<Parameters<typeof init>[0]["integrations"]>,
    unknown[]
>[number];

/**
 * Does the same to everything the server sends to Sentry, also what the SDK
 * captures by itself. Belongs in the `integrations` of the Node and edge
 * `Sentry.init`; Prisma does not run in the browser.
 */
export const queryValuesIntegration: Integration = {
    name: "QueryValues",
    setup(client) {
        client.on("beforeEnvelope", (envelope) => {
            for (const item of envelope[1]) {
                item[1] = removeFromData(item[1]) as (typeof item)[1];
            }
        });
    },
};
