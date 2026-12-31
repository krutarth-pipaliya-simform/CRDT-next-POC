"use client";

import { useEffect, useState } from "react";

import { listOutboxTasks, subscribeToOutbox } from "../lib/outbox";
import type { OutboxEntry } from "../types";

/**
 * The signed-in person's tasks that are not on the server yet, waiting or
 * refused: of one board, or of every workspace.
 */
export function useOutboxTasks(
    userId: string,
    workspaceId?: string,
): OutboxEntry[] {
    const [entries, setEntries] = useState<OutboxEntry[]>([]);

    useEffect(() => {
        let current = true;
        const load = () => {
            listOutboxTasks(userId, workspaceId).then(
                (found) => {
                    if (current) setEntries(found);
                },
                // No IndexedDB (a private window): nothing was queued either.
                () => undefined,
            );
        };
        load();
        const unsubscribe = subscribeToOutbox(load);
        return () => {
            current = false;
            unsubscribe();
        };
    }, [userId, workspaceId]);

    return entries;
}
