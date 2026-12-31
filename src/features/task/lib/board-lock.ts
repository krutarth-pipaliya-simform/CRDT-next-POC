import type { Prisma, TaskStatus } from "@prisma/client";

import { db } from "@/lib/db";

import { byPosition, makeRoom, type DropNeighbours } from "./position";

import "server-only";

/**
 * Makes every other task write in the workspace wait until `tx` ends. Take it
 * after `withMembersLock`, where both are needed, and before any row lock
 * (links, members, tasks): every holder does, and another order deadlocks.
 */
export async function lockBoard(
    tx: Prisma.TransactionClient,
    workspaceId: string,
): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`board:${workspaceId}`}))`;
}

/**
 * Runs a task write while no other task write in the workspace can run, so it
 * may read a row, decide and write it back: two people saving at once cannot
 * both pass a conflict check, and `updatedAt` only ever goes forward. Keep
 * `write` to queries; notify and publish after it returns.
 */
export function withBoardLock<T>(
    workspaceId: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
    return db.$transaction(async (tx) => {
        await lockBoard(tx, workspaceId);
        return write(tx);
    });
}

/**
 * Spread into an update's `data`. Boards ignore a task whose `updatedAt` is
 * older than theirs, so a write must always be later than the one before it,
 * even when that one came from a server whose clock runs ahead.
 */
export function laterThan(before: { updatedAt: Date }): { updatedAt?: Date } {
    return before.updatedAt >= new Date()
        ? { updatedAt: new Date(before.updatedAt.getTime() + 1) }
        : {};
}

/**
 * The position for a card placed in a column (see `makeRoom`), after moving
 * the cards below it down where there was no room left. Returns the ids of
 * those too: publish them with the card once the write is committed. Call it
 * inside `withBoardLock`.
 *
 * Cards that only made room were not edited, so their `updatedAt` goes up by
 * the one millisecond that makes boards take the new position, and no more.
 */
export async function freePosition(
    tx: Prisma.TransactionClient,
    {
        workspaceId,
        taskId,
        status,
        ...target
    }: DropNeighbours & {
        workspaceId: string;
        taskId: string;
        status: TaskStatus;
        position: number;
    },
): Promise<{ position: number; shiftedIds?: string[] }> {
    const column = await tx.task.findMany({
        where: { workspaceId, status, id: { not: taskId } },
        select: { id: true, position: true },
    });
    const { position, shifted } = makeRoom(column.sort(byPosition), target);
    if (shifted.length === 0) return { position };

    const shiftedIds = shifted.map((card) => card.id);
    const positions = shifted.map((card) => card.position);
    await tx.$executeRaw`
        UPDATE "Task" AS task
        SET "position" = room."position",
            "updatedAt" = task."updatedAt" + interval '1 millisecond'
        FROM unnest(${shiftedIds}::text[], ${positions}::float8[])
            AS room("id", "position")
        WHERE task."id" = room."id"`;
    return { position, shiftedIds };
}
