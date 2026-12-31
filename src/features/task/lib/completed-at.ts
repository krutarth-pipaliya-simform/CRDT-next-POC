import type { TaskStatus } from "@prisma/client";

/**
 * The `completedAt` to write together with `status`. Every write that sets a
 * status must include it: entering `DONE` stamps the time, staying there
 * keeps the first stamp, and any other column clears it. `previous` is the
 * stored row: outside `DONE` its date is stale (an app version from before
 * `completedAt` reopens a task without clearing it) and is not reused.
 */
export function completedAtFor(
    status: TaskStatus,
    previous?: { status: TaskStatus; completedAt: Date | null },
): Date | null {
    if (status !== "DONE") return null;
    const kept = previous?.status === "DONE" ? previous.completedAt : null;
    return kept ?? new Date();
}
