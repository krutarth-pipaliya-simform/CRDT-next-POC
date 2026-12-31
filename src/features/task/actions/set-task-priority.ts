"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { setTaskPrioritySchema } from "@/schemas/task";

import { laterThan, withBoardLock } from "../lib/board-lock";
import { taskAssigneeInclude, toBoardTask } from "../lib/task-select";
import {
    TASK_GONE,
    TASK_OTHER_USER,
    type TaskWithAssignee,
    type TaskWriteFailure,
} from "../types";

export type SetTaskPriorityResult =
    { success: true; data: TaskWithAssignee } | TaskWriteFailure;

/**
 * Sets a task's priority to a given value. The badge cycles locally and sends
 * only where the clicking stopped, so this takes the target rather than
 * "next", which would also make a retried request move it twice.
 */
export async function setTaskPriorityAction(
    input: unknown,
): Promise<SetTaskPriorityResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = setTaskPrioritySchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    if (validated.data.userId !== session.user.id) return TASK_OTHER_USER;

    const { taskId, priority } = validated.data;

    const task = await db.task.findUnique({
        where: { id: taskId },
        select: { id: true, workspaceId: true },
    });

    if (!task) {
        return TASK_GONE;
    }

    const role = await getWorkspaceRole(task.workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to modify tasks in this workspace",
        };
    }

    try {
        const updated = await withBoardLock(task.workspaceId, async (tx) => {
            const before = await tx.task.findUnique({
                where: { id: taskId },
                select: { updatedAt: true },
            });
            if (!before) return null;
            return tx.task.update({
                where: { id: taskId },
                data: { priority, ...laterThan(before) },
                include: taskAssigneeInclude,
            });
        });
        if (!updated) return TASK_GONE;

        boardBus.publish(updated.workspaceId, { taskId });

        revalidatePath(`/${task.workspaceId}/tasks`);
        return { success: true, data: toBoardTask(updated) };
    } catch (error) {
        reportError("[task] priority change failed", error, {
            workspaceId: task.workspaceId,
        });
        return {
            success: false,
            error: "The priority was not saved because of a server problem. Try again in a moment.",
        };
    }
}
