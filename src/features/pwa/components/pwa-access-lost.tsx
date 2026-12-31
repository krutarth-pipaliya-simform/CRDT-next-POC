"use client";

import { useEffect } from "react";

import { recheckSavedPages } from "../lib/saved-pages";

/**
 * Mounted on the access-denied page. Following a link into a workspace that
 * was lost never passes the service worker as a page, so it is told here to
 * check the workspaces it has saved.
 */
export function PwaAccessLost() {
    useEffect(() => {
        void recheckSavedPages().catch(() => undefined);
    }, []);

    return null;
}
