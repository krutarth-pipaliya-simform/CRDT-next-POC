import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

import { positionBetween } from "./position";

import "server-only";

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
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`board:${workspaceId}`}))`;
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
 * `position`, or just after it when another card in the column already has
 * it: two people dropping cards into the same gap compute the same number,
 * and a tie has no order. Call it inside `withBoardLock`.
 */
export async function freePosition(
    tx: Prisma.TransactionClient,
    {
        workspaceId,
        taskId,
        status,
        position,
    }: {
        workspaceId: string;
        taskId: string;
        status: Prisma.TaskCreateInput["status"];
        position: number;
    },
): Promise<number> {
    const others = { workspaceId, status, id: { not: taskId } };
    const taken = await tx.task.findFirst({
        where: { ...others, position },
        select: { id: true },
    });
    if (!taken) return position;

    const next = await tx.task.findFirst({
        where: { ...others, position: { gt: position } },
        orderBy: { position: "asc" },
        select: { position: true },
    });
    return positionBetween(position, next?.position);
}
