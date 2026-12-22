"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { updateTaskSchema } from "@/schemas/task";

import { isWorkspaceMember } from "../lib/assignee";
import { completedAtFor } from "../lib/completed-at";
import { notifyTaskChange } from "../lib/notify-task-change";
import type { TaskWithAssignee } from "../types";

export type UpdateTaskResult =
    | { success: true; data: TaskWithAssignee }
    | { success: false; error: string };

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

    const {
        taskId,
        title,
        description,
        status,
        priority,
        assigneeId,
        dueDate,
        position,
    } = validated.data;

    const existing = await db.task.findUnique({
        where: { id: taskId },
        select: {
            id: true,
            workspaceId: true,
            status: true,
            completedAt: true,
            assignee: { select: { userId: true } },
        },
    });

    if (!existing) {
        return { success: false, error: "Task not found" };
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
                parsedDueDate = !isNaN(d.getTime()) ? d : null;
            }
        }

        const task = await db.task.update({
            where: { id: taskId },
            data: {
                ...(title !== undefined ? { title } : {}),
                ...(description !== undefined
                    ? { description: description?.trim() || null }
                    : {}),
                ...(status !== undefined
                    ? {
                          status,
                          completedAt: completedAtFor(
                              status,
                              existing.completedAt,
                          ),
                      }
                    : {}),
                ...(priority !== undefined ? { priority } : {}),
                ...(assignee !== undefined ? { assigneeId: assignee } : {}),
                ...(parsedDueDate !== undefined
                    ? { dueDate: parsedDueDate }
                    : {}),
                ...(position !== undefined ? { position } : {}),
            },
            include: {
                assignee: {
                    include: {
                        user: {
                            select: {
                                id: true,
                                name: true,
                                email: true,
                                image: true,
                            },
                        },
                    },
                },
            },
        });

        await notifyTaskChange({
            task,
            previousStatus: existing.status,
            previousAssigneeUserId: existing.assignee?.userId ?? null,
            actorId: session.user.id,
        });

        revalidatePath(`/${existing.workspaceId}/tasks`);
        return { success: true, data: task };
    } catch {
        return { success: false, error: "Failed to update task" };
    }
}
