import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import { ACTIVITY_SELECT, toActivityPayload } from "../lib/serialize";
import { ACTIVITY_STREAM_LIMIT, type ActivityPayload } from "../types";

import "server-only";

/**
 * The workspace's latest events, newest first. Checks access itself, so a
 * caller who cannot open the workspace gets nothing whatever page asks.
 */
export async function getActivityEvents(
    workspaceId: string,
    limit: number = ACTIVITY_STREAM_LIMIT,
): Promise<ActivityPayload[]> {
    if (!(await getWorkspaceRole(workspaceId))) return [];

    const rows = await db.activityEvent.findMany({
        where: { workspaceId },
        select: ACTIVITY_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
    });
    return rows.map(toActivityPayload);
}
