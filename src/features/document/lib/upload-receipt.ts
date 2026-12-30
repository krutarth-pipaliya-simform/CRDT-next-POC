import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env";

import "server-only";

/** Long enough for the answer to arrive, short enough to be no way to edit. */
const RECEIPT_LIFETIME_MS = 5 * 60 * 1000;

function sign(url: string, userId: string, expiresAt: number): string {
    return createHmac("sha256", env.AUTH_SECRET)
        .update(JSON.stringify(["discard-upload", url, userId, expiresAt]))
        .digest("base64url");
}

/**
 * Proof that `userId` has just uploaded `url`, handed to the page with the
 * address. Nothing else records who stored a file, and everyone in the
 * workspace knows the addresses of the images in its documents.
 */
export function signUploadReceipt(
    url: string,
    userId: string,
    now: number = Date.now(),
): string {
    const expiresAt = now + RECEIPT_LIFETIME_MS;
    return `${expiresAt}.${sign(url, userId, expiresAt)}`;
}

export function isUploadReceipt(
    receipt: string,
    url: string,
    userId: string,
    now: number = Date.now(),
): boolean {
    const [expiry, signature, extra] = receipt.split(".");
    const expiresAt = Number(expiry);
    if (!signature || extra !== undefined || !(expiresAt > now)) return false;

    const expected = Buffer.from(sign(url, userId, expiresAt));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
}
