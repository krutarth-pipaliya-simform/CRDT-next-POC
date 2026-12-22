import type { TaskStatus } from "@prisma/client";

/**
 * The `completedAt` to write together with `status`. Every write that sets a
 * status must include it: entering `DONE` stamps the time, staying there
 * keeps the first stamp, and any other column clears it.
 */
export function completedAtFor(
    status: TaskStatus,
    previousCompletedAt: Date | null = null,
): Date | null {
    return status === "DONE" ? (previousCompletedAt ?? new Date()) : null;
}
