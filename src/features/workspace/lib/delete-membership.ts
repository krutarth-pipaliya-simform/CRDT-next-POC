import type { Prisma } from "@prisma/client";

import { boardBus } from "@/lib/board-bus";

import "server-only";

/**
 * Deletes a membership inside the caller's transaction. The database clears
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
