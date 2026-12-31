import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
    // Self-contained server bundle (.next/standalone) for the Docker image.
    // Not on Vercel (which sets VERCEL=1 at build time): Vercel packages the
    // build through its own adapter (`onBuildComplete`), which Next does not
    // support together with standalone output, and the deployment fails
    // looking for `.next/next-server.js.nft.json`.
    output: process.env.VERCEL ? undefined : "standalone",
    env: {
        // Inlined into server and browser code; see `src/lib/upload-rules.ts`.
        // Not in development, where a pulled Vercel `.env` also sets VERCEL.
        BUILT_FOR_VERCEL:
            process.env.VERCEL && process.env.NODE_ENV === "production"
                ? "1"
                : "",
    },
    images: {
        remotePatterns: [
            {
                protocol: "https",
                hostname: "lh3.googleusercontent.com",
                pathname: "/**",
            },
            {
                protocol: "https",
                hostname: "avatars.githubusercontent.com",
                pathname: "/**",
            },
        ],
    },
    experimental: {
        serverActions: {
            // Uploads go through Server Actions; the largest is a chat file
            // (CHAT_ATTACHMENT_MAX_BYTES, 8 MB) plus multipart overhead.
            // Vercel's own limit is lower; see `src/lib/upload-rules.ts`.
            bodySizeLimit: "9mb",
        },
    },
    headers: async () => [
        // No other site may show our pages in a frame. Uploaded files are
        // left out: their route sends a stricter policy of its own, which
        // must not be replaced.
        {
            source: "/((?!api/uploads/).*)",
            headers: [
                {
                    key: "Content-Security-Policy",
                    value: "frame-ancestors 'self'",
                },
            ],
        },
        // The browser must always ask for the current service worker, and never
        // run one that was served as something else.
        ...["/sw.js", "/sw-push.js"].map((source) => ({
            source,
            headers: [
                {
                    key: "Content-Type",
                    value: "application/javascript; charset=utf-8",
                },
                {
                    key: "Cache-Control",
                    value: "no-cache, no-store, must-revalidate",
                },
                { key: "X-Content-Type-Options", value: "nosniff" },
            ],
        })),
        // Pages with a token in their address; sign-in and registration have
        // an invitation's in `callbackUrl`. A <meta> tag comes too late for
        // the fonts and styles the browser asks for first; their Referer had
        // the token.
        ...[
            "/reset-password",
            "/verify-email",
            "/invite/:token",
            "/login",
            "/register",
        ].map((source) => ({
            source,
            headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
        })),
    ],
    // Required to allow other devices on LAN to use the dev server properly
    allowedDevOrigins: ["172.16.6.126"],
};

const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN;

// Sentry build options. Without SENTRY_AUTH_TOKEN (every local build) no
// source maps are uploaded and nothing about the build changes; the tunnel
// route only exists when a DSN is configured.
export default withSentryConfig(nextConfig, {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    silent: !process.env.CI,
    telemetry: false,
    sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
    widenClientFileUpload: true,
    // Sends browser events through our own origin so ad blockers do not drop
    // them. `src/proxy.ts` excludes this path from its login redirect. Because
    // `src/app/sentry-tunnel/route.ts` exists, the plugin routes this path to
    // that handler, which forwards the envelope without the request's cookies.
    tunnelRoute: sentryDsn ? "/monitoring" : undefined,
});
