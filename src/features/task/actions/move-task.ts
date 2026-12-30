"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { moveTaskSchema } from "@/schemas/task";

import { freePosition, laterThan, withBoardLock } from "../lib/board-lock";
import { completedAtFor } from "../lib/completed-at";
import { notifyTaskChange } from "../lib/notify-task-change";
import { taskAssigneeInclude, toBoardTask } from "../lib/task-select";
import {
    TASK_GONE,
    TASK_OTHER_USER,
    type TaskWithAssignee,
    type TaskWriteFailure,
} from "../types";

export type MoveTaskResult =
    | {
          success: true;
          data: TaskWithAssignee;
          /** Cards below it that moved down to make room, if any. */
          shifted?: TaskWithAssignee[];
      }
    | TaskWriteFailure;

/** Read once to find the workspace, and again under the board's lock. */
const TASK_BEFORE_WRITE = {
    id: true,
    workspaceId: true,
    status: true,
    completedAt: true,
    updatedAt: true,
    assignee: { select: { userId: true } },
} as const;

export async function moveTaskAction(input: unknown): Promise<MoveTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = moveTaskSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    if (validated.data.userId !== session.user.id) return TASK_OTHER_USER;

    const { taskId, status, position, aboveId, belowId } = validated.data;

    const task = await db.task.findUnique({
        where: { id: taskId },
        select: TASK_BEFORE_WRITE,
    });

    if (!task) {
        return TASK_GONE;
    }

    const role = await getWorkspaceRole(task.workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to move tasks in this workspace",
        };
    }

    try {
        const result = await withBoardLock(task.workspaceId, async (tx) => {
            const before = await tx.task.findUnique({
                where: { id: taskId },
                select: TASK_BEFORE_WRITE,
            });
            if (!before) return null;

            const place = await freePosition(tx, {
                workspaceId: task.workspaceId,
                taskId,
                status,
                position,
                aboveId,
                belowId,
            });
            const moved = await tx.task.update({
                where: { id: taskId },
                data: {
                    status,
                    position: place.position,
                    completedAt: completedAtFor(status, before),
                    ...laterThan(before),
                },
                include: taskAssigneeInclude,
            });
            const { shiftedIds } = place;
            const shifted =
                shiftedIds &&
                (await tx.task.findMany({
                    where: { id: { in: shiftedIds } },
                    include: taskAssigneeInclude,
                }));
            return { before, moved, shifted, shiftedIds };
        });
        if (!result) return TASK_GONE;
        const { before, moved, shifted, shiftedIds } = result;
        const data = toBoardTask(moved);

        boardBus.publish(moved.workspaceId, { taskId, shiftedIds });
        await notifyTaskChange({
            task: data,
            previousStatus: before.status,
            previousAssigneeUserId: before.assignee?.userId ?? null,
            actorId: session.user.id,
        });

        revalidatePath(`/${task.workspaceId}/tasks`);
        return { success: true, data, shifted: shifted?.map(toBoardTask) };
    } catch (error) {
        reportError("[task] move failed", error, {
            workspaceId: task.workspaceId,
        });
        return {
            success: false,
            error: "The card could not be moved because of a server problem. Try again in a moment.",
        };
    }
}
