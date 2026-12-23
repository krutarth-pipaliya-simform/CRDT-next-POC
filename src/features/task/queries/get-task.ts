import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import { taskAssigneeInclude, toBoardTask } from "../lib/task-select";
import type { TaskWithAssignee } from "../types";

import "server-only";

export async function getTask(
    taskId: string,
): Promise<TaskWithAssignee | null> {
    const task = await db.task.findUnique({
        where: { id: taskId },
        include: taskAssigneeInclude,
    });

    if (!task) {
        return null;
    }

    const role = await getWorkspaceRole(task.workspaceId);
    if (!role) {
        return null;
    }

    return toBoardTask(task);
}
