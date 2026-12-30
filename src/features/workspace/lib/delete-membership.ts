import { Prisma } from "@prisma/client";

import { lockBoard } from "@/features/task/lib/board-lock";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";

import { isSerializationConflict } from "./serialization-conflict";

import "server-only";

const ATTEMPTS = 5;

/**
 * The transaction around `deleteMembership`: serializable, holding the board
 * lock, because the delete also writes the person's tasks. Postgres takes the
 * snapshot before the wait for the lock is over, so a task moved meanwhile
 * aborts it; it then runs again from the start. `run` must cope with that.
 */
export async function departureTransaction<T>(
    workspaceId: string,
    run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await db.$transaction(
                async (tx) => {
                    await lockBoard(tx, workspaceId);
                    return run(tx);
                },
                {
                    isolationLevel:
                        Prisma.TransactionIsolationLevel.Serializable,
                },
            );
        } catch (error) {
            if (attempt === ATTEMPTS || !isSerializationConflict(error)) {
                throw error;
            }
        }
    }
}

/**
 * Deletes a membership inside a `departureTransaction`. The database clears
 * the person from the tasks assigned to them, which no task write announces,
 * so this returns those tasks' ids: once the transaction is committed, pass
 * them to `announceDeparture`.
 */
export async function deleteMembership(
    tx: Prisma.TransactionClient,
    memberId: string,
): Promise<string[]> {
    const tasks = await tx.task.findMany({
        where: { assigneeId: memberId },
        select: { id: true },
    });
    await tx.workspaceMember.delete({ where: { id: memberId } });
    return tasks.map((task) => task.id);
}

/**
 * Closes the person's own open board, or makes it read-only where visitors
 * may look, and shows everyone which tasks lost their assignee.
 */
export function announceDeparture(
    workspaceId: string,
    userId: string,
    taskIds: readonly string[],
): void {
    boardBus.publish(workspaceId, { roleOf: userId });
    for (const taskId of taskIds) boardBus.publish(workspaceId, { taskId });
}
