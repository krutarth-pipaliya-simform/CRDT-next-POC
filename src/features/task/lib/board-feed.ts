import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import type { SseChannel, SseFeed } from "@/lib/sse-stream";

import { taskAssigneeInclude, toBoardTask } from "./task-select";

import "server-only";

/**
 * Sends a board to one reader: first a `board` frame with every task (so
 * nothing changed before the stream opened, or between two streams, is
 * missed), then a `tasks` frame for each change.
 *
 * Changes only name a task. The reader's role is checked again and the rows
 * are read right before each frame, one frame at a time, so nobody receives a
 * task after losing access and the last frame always has the latest state.
 * Someone without access gets `revoked` and this feed ends, while the stream
 * goes on. A failed read ends the stream: the client reconnects and gets the
 * whole board again.
 */
export function subscribeBoardFeed(
    channel: SseChannel,
    userId: string,
    workspaceId: string,
): SseFeed {
    let isOpen = true;
    let isSending = false;
    let owesBoard = true;
    let owesCheck = false;
    const changed = new Set<string>();

    async function send(): Promise<void> {
        if (isSending) return;
        isSending = true;
        let isCheckOnly = false;
        try {
            while (isOpen && (owesBoard || owesCheck || changed.size > 0)) {
                const ids = owesBoard ? null : [...changed];
                owesBoard = false;
                owesCheck = false;
                changed.clear();
                isCheckOnly = ids?.length === 0;

                const [role, rows] = await Promise.all([
                    getWorkspaceRoleForUser(userId, workspaceId),
                    isCheckOnly
                        ? []
                        : db.task.findMany({
                              where: {
                                  workspaceId,
                                  ...(ids ? { id: { in: ids } } : {}),
                              },
                              include: taskAssigneeInclude,
                          }),
                ]);
                if (!isOpen) return;
                if (!role) {
                    stop();
                    channel.send("revoked", { workspaceId });
                    return;
                }
                if (isCheckOnly) continue;

                const tasks = rows.map(toBoardTask);
                if (!ids) {
                    channel.send("board", { tasks });
                    continue;
                }
                const found = new Set(tasks.map((task) => task.id));
                channel.send("tasks", {
                    tasks,
                    removedIds: ids.filter((id) => !found.has(id)),
                });
            }
        } catch (error) {
            // A failed check is not a revocation; the next one tries again.
            if (isCheckOnly) return;
            reportError("[task] board feed failed", error, { workspaceId });
            if (isOpen) channel.close();
        } finally {
            isSending = false;
        }
    }

    const unsubscribe = boardBus.subscribe(workspaceId, ({ taskId }) => {
        changed.add(taskId);
        void send();
    });
    const stop = () => {
        isOpen = false;
        unsubscribe();
    };
    void send();

    return {
        stop,
        recheck: () => {
            owesCheck = true;
            void send();
        },
    };
}
