"use client";

import { useSyncExternalStore } from "react";

import { getViewerToday } from "@/lib/due-date";

function subscribe(onChange: () => void) {
    // A board left open past midnight moves on to the next day.
    const timer = setInterval(onChange, 60_000);
    return () => clearInterval(timer);
}

/**
 * The viewer's calendar day (see `getViewerToday`), or null on the server and
 * during hydration: the server does not know the viewer's time zone.
 */
export function useViewerToday(): number | null {
    return useSyncExternalStore(
        subscribe,
        () => getViewerToday(),
        () => null,
    );
}
