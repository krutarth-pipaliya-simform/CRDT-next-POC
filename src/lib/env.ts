import { z } from "zod";

// A blank line in `.env` (`FOO=`) means "unset", not "an invalid empty value".
const blankToUnset = (value: unknown) => (value === "" ? undefined : value);
const optionalText = z.preprocess(blankToUnset, z.string().min(1).optional());
const optionalUrl = z.preprocess(blankToUnset, z.url().optional());

/** A plain http address of this machine: no path, no credentials. */
function isLoopbackOrigin(value: string): boolean {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname) &&
        url.origin === value.replace(/\/$/, "")
    );
}

const envSchema = z.object({
    DATABASE_URL: z.url(), // Works for both postgres:// and prisma://
    AUTH_SECRET: z.string().min(1),
    AUTH_GOOGLE_ID: z.string().optional(),
    AUTH_GOOGLE_SECRET: z.string().optional(),
    NEXT_PUBLIC_WS_URL: optionalUrl,

    // Canonical public origin (e.g. https://app.example.com). When set, links in
    // emails are built from it instead of the request's Host header, which a
    // client controls.
    APP_URL: optionalUrl,

    // Billing (Stripe). Optional at boot so the app still starts without billing
    // configured; `src/lib/stripe.ts` reports the gap where it actually matters.
    STRIPE_SECRET_KEY: optionalText,
    STRIPE_WEBHOOK_SECRET: optionalText,
    STRIPE_PRO_PRICE_ID: optionalText,
    // Optional on its own: without it the Enterprise plan is shown but cannot
    // be bought, and the rest of billing works as before.
    STRIPE_ENTERPRISE_PRICE_ID: optionalText,
    // Test runs only: a Stripe stand-in on this machine. Any other address
    // stops the app here; `src/lib/stripe.ts` never uses it in production.
    STRIPE_API_BASE_URL: optionalText.refine(
        (value) => value === undefined || isLoopbackOrigin(value),
        "STRIPE_API_BASE_URL must be a local address such as http://127.0.0.1:4104",
    ),

    // Headless CMS (Strapi v5 REST). Optional at boot: without them the
    // content pages render a "not configured" notice. See `cms/README.md`.
    CMS_API_URL: optionalUrl,
    CMS_API_TOKEN: optionalText,
    // Shared secret a Strapi webhook sends to POST /api/cms/revalidate.
    CMS_REVALIDATE_SECRET: optionalText,

    // Signs collaboration room tickets (`src/lib/collab-token.ts`); the collab
    // server checks them with the same value. Optional here so the build and
    // development run without it; `collabSecret()` refuses production without it.
    COLLAB_SECRET: optionalText,

    // Web Push (FR-22). All optional: `src/features/push/lib/vapid.ts` checks
    // the three together and turns push off when any is missing or invalid.
    VAPID_PUBLIC_KEY: optionalText,
    VAPID_PRIVATE_KEY: optionalText,
    VAPID_SUBJECT: optionalText,

    // Upload storage (a private Vercel Blob store). Either one turns it on;
    // without them uploads stay on the local disk, and are refused on Vercel.
    // Vercel sets BLOB_STORE_ID when a store is connected to the project.
    BLOB_STORE_ID: optionalText,
    BLOB_READ_WRITE_TOKEN: optionalText,

    // Monitoring (Sentry). All optional: without a DSN the SDK is never
    // initialised. The SDK reads these through `src/lib/sentry-config.ts`
    // (tolerant of blanks and typos); they are listed here so the full set of
    // variables the app understands stays in one place.
    SENTRY_DSN: optionalText,
    NEXT_PUBLIC_SENTRY_DSN: optionalText,
    SENTRY_ORG: optionalText,
    SENTRY_PROJECT: optionalText,
    // Build-time only (source-map upload); never reaches the browser.
    SENTRY_AUTH_TOKEN: optionalText,
});

export const env = envSchema.parse(process.env);
