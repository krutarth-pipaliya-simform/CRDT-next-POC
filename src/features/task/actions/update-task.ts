"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { updateTaskSchema } from "@/schemas/task";

import { isWorkspaceMember } from "../lib/assignee";
import { freePosition, laterThan, withBoardLock } from "../lib/board-lock";
import { completedAtFor } from "../lib/completed-at";
import { notifyTaskChange } from "../lib/notify-task-change";
import {
    conflictingFields,
    toTaskValues,
    type TaskEditField,
} from "../lib/task-edit";
import { taskAssigneeInclude, toBoardTask } from "../lib/task-select";
import {
    TASK_GONE,
    TASK_OTHER_USER,
    type TaskWithAssignee,
    type TaskWriteFailure,
} from "../types";

export type UpdateTaskResult =
    | { success: true; data: TaskWithAssignee }
    | TaskWriteFailure
    | {
          success: false;
          code: "CONFLICT";
          error: string;
          /** The fields someone else changed since the form read them. */
          fields: TaskEditField[];
          /** The task as it is now. */
          current: TaskWithAssignee;
      };

export async function updateTaskAction(
    input: unknown,
): Promise<UpdateTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const rawData =
        input instanceof FormData ? Object.fromEntries(input.entries()) : input;

    const validated = updateTaskSchema.safeParse(rawData);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    if (validated.data.userId !== session.user.id) return TASK_OTHER_USER;

    const {
        taskId,
        title,
        description,
        status,
        priority,
        assigneeId,
        dueDate,
        position,
        base,
    } = validated.data;

    const existing = await db.task.findUnique({
        where: { id: taskId },
        select: { id: true, workspaceId: true },
    });

    if (!existing) {
        return TASK_GONE;
    }

    const role = await getWorkspaceRole(existing.workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to update tasks in this workspace",
        };
    }

    const assignee =
        assigneeId === undefined ? undefined : assigneeId?.trim() || null;
    if (
        assignee &&
        !(await isWorkspaceMember(assignee, existing.workspaceId))
    ) {
        return {
            success: false,
            error: "The assignee is not a member of this workspace",
        };
    }

    try {
        let parsedDueDate: Date | null | undefined = undefined;
        if (dueDate !== undefined) {
            if (dueDate === null || dueDate.trim() === "") {
                parsedDueDate = null;
            } else {
                const d = new Date(dueDate);
                parsedDueDate = !Number.isNaN(d.getTime()) ? d : null;
            }
        }

        const result = await withBoardLock(existing.workspaceId, async (tx) => {
            const before = await tx.task.findUnique({
                where: { id: taskId },
                include: taskAssigneeInclude,
            });
            if (!before) return null;

            const fields = conflictingFields(toTaskValues(before), base ?? {}, {
                title,
                description,
                status,
                priority,
                assigneeId:
                    assignee === undefined ? undefined : (assignee ?? ""),
                dueDate: dueDate === null ? "" : dueDate,
            });
            if (fields.length > 0) return { before, fields };

            // In another column its place may already be taken.
            const isMoving =
                position !== undefined ||
                (status !== undefined && status !== before.status);
            const place = isMoving
                ? await freePosition(tx, {
                      workspaceId: existing.workspaceId,
                      taskId,
                      status: status ?? before.status,
                      position: position ?? before.position,
                  })
                : undefined;

            const row = await tx.task.update({
                where: { id: taskId },
                data: {
                    ...(title !== undefined ? { title } : {}),
                    ...(description !== undefined
                        ? { description: description?.trim() || null }
                        : {}),
                    ...(status !== undefined
                        ? {
                              status,
                              completedAt: completedAtFor(status, before),
                          }
                        : {}),
                    ...(priority !== undefined ? { priority } : {}),
                    ...(assignee !== undefined ? { assigneeId: assignee } : {}),
                    ...(parsedDueDate !== undefined
                        ? { dueDate: parsedDueDate }
                        : {}),
                    ...(place ? { position: place.position } : {}),
                    ...laterThan(before),
                },
                include: taskAssigneeInclude,
            });
            return { before, row, shiftedIds: place?.shiftedIds };
        });
        if (!result) return TASK_GONE;
        if (!result.row) {
            return {
                success: false,
                code: "CONFLICT",
                error: "Someone else changed this task while you were editing it.",
                fields: result.fields,
                current: toBoardTask(result.before),
            };
        }
        const { before, row, shiftedIds } = result;
        const task = toBoardTask(row);

        boardBus.publish(task.workspaceId, { taskId, shiftedIds });
        await notifyTaskChange({
            task,
            previousStatus: before.status,
            previousAssigneeUserId: before.assignee?.userId ?? null,
            actorId: session.user.id,
        });

        revalidatePath(`/${existing.workspaceId}/tasks`);
        return { success: true, data: task };
    } catch (error) {
        reportError("[task] update failed", error, {
            workspaceId: existing.workspaceId,
        });
        return {
            success: false,
            error: "Your changes were not saved because of a server problem. Try again in a moment.",
        };
    }
}
