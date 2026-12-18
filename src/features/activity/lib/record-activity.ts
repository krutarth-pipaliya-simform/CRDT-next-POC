import type { ActivityKind } from "@prisma/client";

import { activityBus } from "@/lib/activity-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

import { ACTIVITY_SELECT, toActivityPayload } from "./serialize";

import "server-only";

export interface RecordActivityInput {
    workspaceId: string;
    kind: ActivityKind;
    actorId?: string | null;
    subject?: string | null;
    detail?: string | null;
    href?: string | null;
}

/**
 * Writes one workspace event and pushes it to everyone streaming that
 * workspace's activity. Best effort, like `notify`: a failure is reported and
 * swallowed, so it can never fail the change that caused it.
 */
export async function recordActivity(
    input: RecordActivityInput,
): Promise<void> {
    try {
        const event = await db.activityEvent.create({
            data: {
                workspaceId: input.workspaceId,
                kind: input.kind,
                actorId: input.actorId ?? null,
                subject: input.subject ?? null,
                detail: input.detail ?? null,
                href: input.href ?? null,
            },
            select: ACTIVITY_SELECT,
        });
        activityBus.publish(input.workspaceId, toActivityPayload(event));
    } catch (error) {
        reportError("Record activity error:", error, {
            workspaceId: input.workspaceId,
        });
    }
}
