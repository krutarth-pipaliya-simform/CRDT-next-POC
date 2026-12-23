import type { init } from "@sentry/nextjs";

type InitOptions = Parameters<typeof init>[0];
type Sdk = typeof import("@sentry/nextjs");
type TransportFactory = NonNullable<InitOptions["transport"]>;

/** One secret of each kind that must never leave, as the app spells it. */
export const SECRETS = {
    invite: "INVITEsecret0123456789",
    reset: "RESETsecret0123456789",
    oauth: "OAUTHsecret0123456789",
    email: "jane.secret",
} as const;

export const SECRET_URLS = {
    invite: `/invite/${SECRETS.invite}`,
    reset: `/reset-password?token=${SECRETS.reset}`,
    oauth: `/api/auth/callback/github?code=${SECRETS.oauth}&state=s`,
    /** Where a signed-out visitor to an invite link is sent. */
    login: `/login?callbackUrl=${encodeURIComponent(`/invite/${SECRETS.invite}`)}`,
    /** The same after a second redirect: encoded twice. */
    nested: `/login?callbackUrl=${encodeURIComponent(`/login?callbackUrl=${encodeURIComponent(`/invite/${SECRETS.invite}`)}`)}`,
    email: `/search?q=${encodeURIComponent(`${SECRETS.email}@corp.io`)}`,
} as const;

/** The body of every envelope the SDK handed to its transport. */
export const envelopes: string[] = [];

/**
 * The real SDK with one change: envelopes are recorded instead of sent. The
 * app's own init files run against it, so what a test sees is what their
 * options do in the installed SDK version, defaults included.
 */
export function recordingSdk(sdk: Sdk): Sdk {
    return {
        ...sdk,
        init: (options: InitOptions) =>
            sdk.init({
                ...options,
                // As in a production build: it puts the DSN in every header.
                tunnel: "/monitoring",
                transport: (
                    transportOptions: Parameters<TransportFactory>[0],
                ) =>
                    sdk.createTransport(transportOptions, async ({ body }) => {
                        envelopes.push(
                            typeof body === "string"
                                ? body
                                : Buffer.from(body).toString(),
                        );
                        return { statusCode: 200 };
                    }),
            }),
    };
}

/** Where a secret was found: `kind @ the text around it`, one per place. */
export function findLeaks(): string[] {
    const text = envelopes.join("\n");
    return Object.entries(SECRETS).flatMap(([kind, secret]) =>
        Array.from(
            text.matchAll(new RegExp(`"[^"]*"[^"]{0,3}"?[^"]*${secret}`, "g")),
            ([match]) => `${kind} @ ${match}`,
        ),
    );
}
