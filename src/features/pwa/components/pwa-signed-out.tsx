"use client";

import { useEffect } from "react";

import {
    closeShownNotifications,
    reconcilePushSubscription,
} from "@/features/push/lib/push-client";

import { forgetSignedOutPages } from "../lib/saved-pages";

/**
 * Mounted on /login and /register, which `proxy.ts` shows only when nobody is
 * signed in (the other auth pages open for signed-in people too, so not there):
 * whatever ended the session (signing out, expiry, a deleted account), the
 * pages saved for offline use go now. The service worker also does this when
 * it sees a signed-out response; this covers arriving without a page load
 * and loads that bypass the worker. A push subscription left by a session that
 * expired goes too, so its notifications stop arriving here, and the ones
 * still on screen are closed.
 */
export function PwaSignedOut() {
    useEffect(() => {
        void forgetSignedOutPages().catch(() => undefined);
        void closeShownNotifications().catch(() => undefined);
        // Asks the server first, so a page restored from history after signing
        // in again cannot turn that person's notifications off.
        void reconcilePushSubscription().catch(() => undefined);
    }, []);

    return null;
}
