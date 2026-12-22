"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { createTaskSchema } from "@/schemas/task";

import { isWorkspaceMember } from "../lib/assignee";
import { completedAtFor } from "../lib/completed-at";
import type { TaskWithAssignee } from "../types";

export type CreateTaskResult =
    | { success: true; data: TaskWithAssignee }
    | { success: false; error: string };

export async function createTaskAction(
    input: unknown,
): Promise<CreateTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const rawData =
        input instanceof FormData ? Object.fromEntries(input.entries()) : input;

    const validated = createTaskSchema.safeParse(rawData);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const {
        workspaceId,
        title,
        description,
        status,
        priority,
        assigneeId,
        dueDate,
    } = validated.data;

    const role = await getWorkspaceRole(workspaceId);
    if (!role || (role !== "ADMIN" && role !== "MEMBER")) {
        return {
            success: false,
            error: "You do not have permission to create tasks in this workspace",
        };
    }

    const assignee = assigneeId?.trim() || null;
    if (assignee && !(await isWorkspaceMember(assignee, workspaceId))) {
        return {
            success: false,
            error: "The assignee is not a member of this workspace",
        };
    }

    try {
        const lastTask = await db.task.findFirst({
            where: { workspaceId, status },
            orderBy: { position: "desc" },
            select: { position: true },
        });
        const position = (lastTask?.position ?? 0) + 1024;

        let parsedDueDate: Date | null = null;
        if (dueDate && dueDate.trim().length > 0) {
            const d = new Date(dueDate);
            if (!isNaN(d.getTime())) {
                parsedDueDate = d;
            }
        }

        const task = await db.task.create({
            data: {
                title,
                description: description?.trim() || null,
                status,
                completedAt: completedAtFor(status),
                priority,
                position,
                dueDate: parsedDueDate,
                assigneeId: assignee,
                workspaceId,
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

        if (task.assignee && task.assignee.userId !== session.user.id) {
            await notify({
                type: "TASK_ASSIGNED",
                title: `You were assigned "${task.title}"`,
                body: task.description,
                href: `/${workspaceId}/tasks`,
                workspaceId,
                actorId: session.user.id,
                recipientIds: [task.assignee.userId],
            });
        }

        await recordActivity({
            workspaceId,
            kind: "TASK_CREATED",
            actorId: session.user.id,
            subject: task.title,
            href: `/${workspaceId}/tasks`,
            targetId: task.id,
        });
        if (task.assignee) {
            await recordActivity({
                workspaceId,
                kind: "TASK_ASSIGNED",
                actorId: session.user.id,
                subject: task.title,
                detail:
                    task.assignee.user.name || task.assignee.user.email || null,
                href: `/${workspaceId}/tasks`,
                targetId: task.id,
            });
        }

        revalidatePath(`/${workspaceId}/tasks`);
        return { success: true, data: task };
    } catch {
        return { success: false, error: "Failed to create task" };
    }
}
