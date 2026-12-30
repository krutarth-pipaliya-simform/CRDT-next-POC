/**
 * Rows this close to the read are never dropped: their timestamp may predate
 * a commit the read did not see. A row really deleted that recently goes at
 * the next snapshot.
 */
export const RECONCILE_MARGIN_MS = 5_000;

/** Up to when a read that began at `asOf` has surely seen every commit. */
export function settledBefore(asOf: string): number {
    return Date.parse(asOf) - RECONCILE_MARGIN_MS;
}

/**
 * The `held` rows that survive a server snapshot (its newest rows). One the
 * snapshot lacks was deleted, and is dropped, when it is older than `settled`
 * and falls strictly inside the snapshot's range: newer than its oldest row (a
 * row tied with it may simply have been cut by the limit), or anywhere when
 * the snapshot is `complete` (held fewer rows than its limit).
 */
export function dropDeleted<T extends { id: string; createdAt: string }>(
    held: T[],
    snapshot: T[],
    { settled, complete }: { settled: number; complete: boolean },
): T[] {
    const onServer = new Set(snapshot.map((item) => item.id));
    const oldest = Math.min(
        ...snapshot.map((item) => Date.parse(item.createdAt)),
    );
    return held.filter((item) => {
        const createdAt = Date.parse(item.createdAt);
        const isCovered =
            createdAt < settled && (complete || createdAt > oldest);
        return onServer.has(item.id) || !isCovered;
    });
}
