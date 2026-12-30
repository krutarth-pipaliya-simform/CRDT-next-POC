"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { forgetActivity } from "@/features/activity/lib/record-activity";
import { auth } from "@/features/auth/lib/auth";
import { forgetNotifications } from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { deleteTaskSchema } from "@/schemas/task";

import { withBoardLock } from "../lib/board-lock";
import { TASK_GONE, TASK_OTHER_USER, type TaskWriteFailure } from "../types";

export type DeleteTaskResult = { success: true } | TaskWriteFailure;

export async function deleteTaskAction(
    input: unknown,
): Promise<DeleteTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const rawData =
        input instanceof FormData ? Object.fromEntries(input.entries()) : input;

    const validated = deleteTaskSchema.safeParse(rawData);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    if (validated.data.userId !== session.user.id) return TASK_OTHER_USER;

    const { taskId } = validated.data;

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
            error: "You do not have permission to delete tasks in this workspace",
        };
    }

    try {
        // Under the lock, so no other write is between reading the task and
        // saving it: that one then finds it gone instead of failing.
        await withBoardLock(task.workspaceId, async (tx) => {
            await tx.task.delete({ where: { id: taskId } });
            await forgetActivity(task.workspaceId, taskId, tx);
            await forgetNotifications(task.workspaceId, taskId, tx);
        });

        boardBus.publish(task.workspaceId, { taskId });
        revalidatePath(`/${task.workspaceId}/tasks`);
        return { success: true };
    } catch (error) {
        // Someone else deleted it between the read and the write.
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2025"
        ) {
            return TASK_GONE;
        }
        reportError("[task] delete failed", error, {
            workspaceId: task.workspaceId,
        });
        return {
            success: false,
            error: "The task was not deleted because of a server problem. Try again in a moment.",
        };
    }
}
