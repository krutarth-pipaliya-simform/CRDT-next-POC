import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import type { SseChannel } from "@/lib/sse-stream";

import "server-only";

/**
 * Assignees without their email address: guests of a public workspace read
 * this too.
 */
const FEED_INCLUDE = {
    assignee: {
        select: {
            id: true,
            workspaceId: true,
            userId: true,
            role: true,
            joinedAt: true,
            user: { select: { id: true, name: true, image: true } },
        },
    },
} as const;

/**
 * Sends a board to one reader: first a `board` frame with every task (so
 * nothing changed before the stream opened, or between two streams, is
 * missed), then a `tasks` frame for each change.
 *
 * Changes only name a task. The reader's role is checked again and the rows
 * are read right before each frame, one frame at a time, so nobody receives a
 * task after losing access and the last frame always has the latest state.
 * Someone without access gets `revoked` and the stream ends. A failed read
 * ends it too: the client reconnects and gets the whole board again.
 */
export function subscribeBoardFeed(
    channel: SseChannel,
    userId: string,
    workspaceId: string,
): () => void {
    let isOpen = true;
    let isSending = false;
    let owesBoard = true;
    const changed = new Set<string>();

    async function send(): Promise<void> {
        if (isSending) return;
        isSending = true;
        try {
            while (isOpen && (owesBoard || changed.size > 0)) {
                const ids = owesBoard ? null : [...changed];
                owesBoard = false;
                changed.clear();

                const [role, tasks] = await Promise.all([
                    getWorkspaceRoleForUser(userId, workspaceId),
                    db.task.findMany({
                        where: {
                            workspaceId,
                            ...(ids ? { id: { in: ids } } : {}),
                        },
                        include: FEED_INCLUDE,
                    }),
                ]);
                if (!isOpen) return;
                if (!role) {
                    channel.send("revoked", { workspaceId });
                    channel.close();
                    return;
                }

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
    void send();

    return () => {
        isOpen = false;
        unsubscribe();
    };
}
