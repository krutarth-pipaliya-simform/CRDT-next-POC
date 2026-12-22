import { createECDH } from "node:crypto";

import { env } from "@/lib/env";

import "server-only";

export interface VapidDetails {
    subject: string;
    publicKey: string;
    privateKey: string;
}

function isContactAddress(subject: string): boolean {
    try {
        return ["mailto:", "https:"].includes(new URL(subject).protocol);
    } catch {
        return false;
    }
}

/** True when the public key is the one that belongs to the private key. */
function isKeyPair(publicKey: string, privateKey: string): boolean {
    // 32 bytes in unpadded base64url. Node also decodes a padded key, but
    // web-push refuses it on every send.
    if (!/^[\w-]{43}$/.test(privateKey)) return false;
    try {
        const curve = createECDH("prime256v1");
        curve.setPrivateKey(Buffer.from(privateKey, "base64url"));
        return curve.getPublicKey().toString("base64url") === publicKey;
    } catch {
        return false;
    }
}

function readVapidDetails(): VapidDetails | null {
    const {
        VAPID_PUBLIC_KEY: publicKey,
        VAPID_PRIVATE_KEY: privateKey,
        VAPID_SUBJECT: subject,
    } = env;

    if (!publicKey && !privateKey && !subject) return null;

    if (!publicKey || !privateKey || !subject) {
        console.warn(
            "[push] Off: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together.",
        );
        return null;
    }
    if (!isKeyPair(publicKey, privateKey)) {
        console.warn("[push] Off: the VAPID keys are not a valid pair.");
        return null;
    }
    if (!isContactAddress(subject)) {
        console.warn(
            "[push] Off: VAPID_SUBJECT must be a mailto: or https: address.",
        );
        return null;
    }
    return { subject, publicKey, privateKey };
}

let details: VapidDetails | null | undefined;

/** The VAPID identity, or `null` when push is not (correctly) configured. */
export function getVapidDetails(): VapidDetails | null {
    if (details === undefined) details = readVapidDetails();
    return details;
}

/** Safe to hand to the browser: it needs the key to subscribe. */
export function getPushPublicKey(): string | null {
    return getVapidDetails()?.publicKey ?? null;
}
