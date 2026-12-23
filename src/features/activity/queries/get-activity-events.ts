import {
    getWorkspaceRole,
    getWorkspaceRoleForUser,
} from "@/features/workspace/lib/rbac";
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
    return readActivityEvents(workspaceId, limit);
}

/**
 * The same read for a caller already identified by `auth()`, for the activity
 * stream, which runs after its response has started.
 */
export async function getActivityEventsForUser(
    userId: string,
    workspaceId: string,
    limit: number = ACTIVITY_STREAM_LIMIT,
): Promise<ActivityPayload[]> {
    if (!(await getWorkspaceRoleForUser(userId, workspaceId))) return [];
    return readActivityEvents(workspaceId, limit);
}

async function readActivityEvents(
    workspaceId: string,
    limit: number,
): Promise<ActivityPayload[]> {
    const rows = await db.activityEvent.findMany({
        where: { workspaceId },
        select: ACTIVITY_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
    });
    return rows.map(toActivityPayload);
}
