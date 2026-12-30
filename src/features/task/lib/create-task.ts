import { Prisma, type TaskStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { parseDueDate } from "@/lib/due-date";
import { reportError } from "@/lib/report-error";
import type { CreateTaskInput } from "@/schemas/task";

import type { TaskWithAssignee } from "../types";
import { isWorkspaceMember } from "./assignee";
import { withBoardLock } from "./board-lock";
import { completedAtFor } from "./completed-at";
import { POSITION_GAP } from "./position";
import { taskAssigneeInclude, toBoardTask } from "./task-select";

import "server-only";

export type CreateTaskOutcome =
    | {
          success: true;
          data: TaskWithAssignee;
          /** False when `clientKey` named a task that already existed. */
          created: boolean;
      }
    | {
          success: false;
          code: "FORBIDDEN" | "INVALID" | "FAILED";
          error: string;
      };

async function nextPosition(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    status: TaskStatus,
): Promise<number> {
    const lastTask = await tx.task.findFirst({
        where: { workspaceId, status },
        orderBy: { position: "desc" },
        select: { position: true },
    });
    return (lastTask?.position ?? 0) + POSITION_GAP;
}

/** The task a client key already made in this workspace, as an outcome. */
async function findByClientKey(
    clientKey: string,
    workspaceId: string,
): Promise<CreateTaskOutcome | null> {
    const existing = await db.task.findUnique({
        where: { clientKey },
        include: taskAssigneeInclude,
    });
    if (!existing) return null;
    // A key used elsewhere says nothing about the task it belongs to.
    if (existing.workspaceId !== workspaceId) {
        return {
            success: false,
            code: "INVALID",
            error: "This task could not be matched to its workspace",
        };
    }
    return { success: true, data: toBoardTask(existing), created: false };
}

/** Tell the assignee, the activity stream and the board's cached page. */
async function announceCreatedTask(
    task: TaskWithAssignee,
    actorId: string,
): Promise<void> {
    const { workspaceId } = task;
    const href = `/${workspaceId}/tasks`;

    if (task.assignee && task.assignee.userId !== actorId) {
        await notify({
            type: "TASK_ASSIGNED",
            title: `You were assigned "${task.title}"`,
            body: task.description,
            href,
            workspaceId,
            actorId,
            recipientIds: [task.assignee.userId],
            target: { kind: "task", id: task.id },
        });
    }

    await recordActivity({
        workspaceId,
        kind: "TASK_CREATED",
        actorId,
        subject: task.title,
        href,
        targetId: task.id,
    });
    if (task.assignee) {
        await recordActivity({
            workspaceId,
            kind: "TASK_ASSIGNED",
            actorId,
            subject: task.title,
            detail: task.assignee.user.name,
            href,
            targetId: task.id,
        });
    }

    revalidatePath(href);
}

/**
 * Creates a task for `userId`, who must already be authenticated. The one
 * write path for new tasks: the Server Action (the dialog) and the offline
 * outbox's route handler both call it, so role checks, notifications and
 * activity cannot differ between them.
 *
 * With a `clientKey` the call is idempotent: a repeat returns the first task
 * and announces nothing.
 */
export async function createTaskForUser(
    userId: string,
    input: CreateTaskInput,
): Promise<CreateTaskOutcome> {
    const { workspaceId, title, description, status, priority, clientKey } =
        input;

    try {
        const role = await getWorkspaceRoleForUser(userId, workspaceId);
        if (role !== "ADMIN" && role !== "MEMBER") {
            return {
                success: false,
                code: "FORBIDDEN",
                error: "You do not have permission to create tasks in this workspace",
            };
        }

        // Before the assignee check: a task that exists stays created even if
        // its assignee has left since.
        if (clientKey) {
            const existing = await findByClientKey(clientKey, workspaceId);
            if (existing) return existing;
        }

        const assigneeId = input.assigneeId?.trim() || null;
        if (assigneeId && !(await isWorkspaceMember(assigneeId, workspaceId))) {
            return {
                success: false,
                code: "INVALID",
                error: "The assignee is not a member of this workspace",
            };
        }

        const row = await withBoardLock(workspaceId, async (tx) =>
            tx.task.create({
                data: {
                    title,
                    description: description?.trim() || null,
                    status,
                    completedAt: completedAtFor(status),
                    priority,
                    position: await nextPosition(tx, workspaceId, status),
                    // The schema has checked it; blank means no due date.
                    dueDate: input.dueDate ? parseDueDate(input.dueDate) : null,
                    assigneeId,
                    workspaceId,
                    clientKey: clientKey ?? null,
                },
                include: taskAssigneeInclude,
            }),
        );
        const task = toBoardTask(row);

        boardBus.publish(workspaceId, { taskId: task.id });
        await announceCreatedTask(task, userId);
        return { success: true, data: task, created: true };
    } catch (error) {
        // Two sends of one task at the same moment: the unique key let one
        // through, and this is the other.
        if (
            clientKey &&
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
        ) {
            const existing = await findByClientKey(
                clientKey,
                workspaceId,
            ).catch(() => null);
            if (existing) return existing;
        }

        reportError("[task] create failed", error, { workspaceId });
        return {
            success: false,
            code: "FAILED",
            error: "Failed to create task",
        };
    }
}
