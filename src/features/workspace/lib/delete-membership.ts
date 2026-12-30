import type { Prisma } from "@prisma/client";

import { lockBoard } from "@/features/task/lib/board-lock";
import { boardBus } from "@/lib/board-bus";

import { withMembersLock } from "./members-lock";

import "server-only";

/**
 * The transaction around `deleteMembership`. It holds the members lock and,
 * because the delete also writes the person's tasks, the board lock. Each
 * statement in `run` sees what those waited for, so nothing has to run again.
 */
export function departureTransaction<T>(
    workspaceId: string,
    run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
    return withMembersLock(workspaceId, async (tx) => {
        await lockBoard(tx, workspaceId);
        return run(tx);
    });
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
