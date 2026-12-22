"use client";

import { useEffect, useMemo, useRef } from "react";

import { createRetrier, type Retrier } from "@/lib/retrier";

/**
 * `createRetrier` for a component: owed work is also attempted as soon as the
 * browser reports it is online again, and dropped on unmount. The latest
 * `attempt` is always the one that runs, so it need not be memoised.
 */
export function useRetrier(
    attempt: () => Promise<boolean>,
): Omit<Retrier, "dispose"> {
    const attemptRef = useRef(attempt);
    const retrierRef = useRef<Retrier | null>(null);

    useEffect(() => {
        attemptRef.current = attempt;
    }, [attempt]);

    useEffect(() => {
        const retrier = createRetrier(() => attemptRef.current());
        retrierRef.current = retrier;
        window.addEventListener("online", retrier.nudge);

        return () => {
            window.removeEventListener("online", retrier.nudge);
            retrier.dispose();
            retrierRef.current = null;
        };
    }, []);

    return useMemo(
        () => ({
            run: () => retrierRef.current?.run(),
            arm: () => retrierRef.current?.arm(),
            nudge: () => retrierRef.current?.nudge(),
        }),
        [],
    );
}
