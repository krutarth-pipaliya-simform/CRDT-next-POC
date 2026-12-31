import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import { taskAssigneeInclude, toBoardTask } from "../lib/task-select";
import type { TaskWithAssignee } from "../types";

import "server-only";

export async function getWorkspaceTasks(
    workspaceId: string,
): Promise<TaskWithAssignee[]> {
    const role = await getWorkspaceRole(workspaceId);
    if (!role) {
        return [];
    }

    const rows = await db.task.findMany({
        where: { workspaceId },
        include: taskAssigneeInclude,
        orderBy: [{ position: "asc" }, { createdAt: "desc" }, { id: "asc" }],
    });
    return rows.map(toBoardTask);
}
