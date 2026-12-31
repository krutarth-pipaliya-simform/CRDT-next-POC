import { headers } from "next/headers";

import { stripTrailingSlashes } from "@/lib/strip-trailing-slashes";

/**
 * Resolves the application base URL: the configured `APP_URL` when there is
 * one, otherwise the incoming request's headers.
 *
 * Production never falls back to the request: the Host header is
 * client-controlled, so a password reset or verification link built from it
 * could be pointed at another site. There, `APP_URL` (or Vercel's own
 * `VERCEL_URL`, which the platform sets) is required.
 */
export async function getAppUrl(): Promise<string> {
    const configured = process.env.APP_URL;
    if (configured) {
        return stripTrailingSlashes(configured);
    }

    if (process.env.NODE_ENV === "production") {
        const vercelUrl = process.env.VERCEL_URL;
        if (vercelUrl) {
            return `https://${vercelUrl}`;
        }
        throw new Error(
            "APP_URL must be set in production; links are not built from the request's Host header.",
        );
    }

    const headersList = await headers();
    const host = headersList.get("host") || "localhost:3000";
    const isLocalNetwork =
        host.startsWith("localhost") ||
        host.startsWith("127.0.0.1") ||
        host.startsWith("172.") ||
        host.startsWith("192.168.") ||
        host.startsWith("10.");
    const protocol =
        headersList.get("x-forwarded-proto") ??
        (isLocalNetwork ? "http" : "https");
    return `${protocol}://${host}`;
}
