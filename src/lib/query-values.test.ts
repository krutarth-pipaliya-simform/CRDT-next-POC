import { captureException, captureRequestError, flush } from "@sentry/nextjs";

import { db } from "@/lib/db";
import { removeQueryValues } from "@/lib/query-values";
import { reportError } from "@/lib/report-error";
import { envelopes } from "@/test/sentry-envelopes";

jest.mock("@sentry/nextjs", () =>
    jest
        .requireActual("@/test/sentry-envelopes")
        .recordingSdk(jest.requireActual("@sentry/nextjs")),
);

// Joined, because Sentry also sends the source lines around a stack frame.
const VALUE = ["PRIVATE", "chat"].join("");

/** Prisma checks the arguments before it connects, so no database is used. */
async function refusedCall(call: () => Promise<unknown>): Promise<Error> {
    const error = await call().catch((e: unknown) => e);
    if (!(error instanceof Error)) throw new Error("the call was not refused");
    return error;
}

const wrongType = () =>
    refusedCall(() =>
        db.message.create({
            data: {
                body: `${VALUE}\n\nArgument \`${VALUE}\`\n    at ${VALUE} (/${VALUE}.js:1:2)`,
                workspaceId: "w1",
                // @ts-expect-error a bug the types would normally catch
                authorId: 5,
            },
        }),
    );

beforeAll(async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE = "1";
    await import("@/sentry.server.config");
});

it("names what was wrong with a query, never the values in it", async () => {
    const error = await wrongType();
    expect(error.message).toContain(VALUE);

    removeQueryValues(error);
    expect(error.name).toBe("PrismaClientValidationError");
    expect(error.message.trim()).toBe(
        "Invalid `db.message.create()` invocation: Argument `authorId`: Invalid value provided. Expected String, provided Int.",
    );
    expect(error.stack).toContain("\n    at ");
    expect(error.stack).not.toContain(VALUE);
});

it("hides an argument name that is not one", async () => {
    const error = await refusedCall(() =>
        db.message.findMany({
            where: { [`${VALUE} text`]: 1 },
        }),
    );
    removeQueryValues(error);
    expect(error.message).toContain("Unknown argument `…`.");
    expect(error.stack).not.toContain(VALUE);
});

it("keeps no part of a message that was cut short", async () => {
    const { message } = await wrongType();
    const error = new Error(message.slice(0, message.indexOf(VALUE) + 5));
    removeQueryValues(error);
    expect(error.message).not.toContain("PRIV");
});

it("leaves other database errors as they are", () => {
    const message =
        "\nInvalid `prisma.user.findUnique()` invocation:\n\n\nCan't reach database server at 127.0.0.1:1";
    const error = new Error(message);
    removeQueryValues(error);
    expect(error.message).toBe(message);
});

it("keeps the reason when `next dev` quotes the source around the call", () => {
    const message =
        "\nInvalid `client.user.findUnique()` invocation in\n/app/find-user.ts:8:20\n\n  7 return db.user.findUnique({\n→ 8     where: { email },\nCan't reach database server at 127.0.0.1:1";
    const error = new Error(message);
    error.name = "PrismaClientKnownRequestError";
    removeQueryValues(error);
    expect(error.message).toBe(message);
});

it("reports a frozen error instead of throwing", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.freeze(await wrongType());
    expect(() => reportError("frozen", error)).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
});

it("sends no value to Sentry, whichever way the error gets there", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    reportError("direct", await wrongType());
    reportError("nested", new Error("outer", { cause: await wrongType() }));
    // Neither goes through reportError: a global handler, and what
    // `onRequestError` in instrumentation.ts is.
    captureException(new Error("outer", { cause: await wrongType() }));
    captureRequestError(
        await wrongType(),
        { path: "/w1/chat", method: "POST", headers: {} },
        { routerKind: "App Router", routePath: "/chat", routeType: "action" },
    );
    // A batch, also as text in the details.
    const batch = await refusedCall(() =>
        // @ts-expect-error a bug the types would normally catch
        db.$transaction([db.message.findMany({ take: VALUE })]),
    );
    captureException(batch, { extra: { text: String(batch) } });
    await flush(2000);

    const text = envelopes.join("\n");
    expect(
        text.match(/"type":"PrismaClientValidationError"/g)?.length,
    ).toBeGreaterThanOrEqual(5);
    expect(text).not.toContain(VALUE);
    for (const [, error] of log.mock.calls) {
        expect(error.stack).not.toContain(VALUE);
        expect(error.cause?.stack ?? "").not.toContain(VALUE);
    }
    log.mockRestore();
});
