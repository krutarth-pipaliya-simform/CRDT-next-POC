import type { ActivityKind, Prisma } from "@prisma/client";

import { activityBus } from "@/lib/activity-bus";
import { db } from "@/lib/db";
import { lockTarget, type EventTarget } from "@/lib/lock-target";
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
    /** The task or document the event is about; see `forgetActivity`. */
    targetId?: string | null;
}

/** The event's task or document, if it is about one. */
function targetOf({ kind, targetId }: RecordActivityInput): EventTarget | null {
    if (!targetId) return null;
    return {
        kind: kind === "DOCUMENT_CREATED" ? "document" : "task",
        id: targetId,
    };
}

/**
 * Writes one workspace event and pushes it to everyone streaming that
 * workspace's activity. Best effort, like `notify`: a failure is reported and
 * swallowed, so it can never fail the change that caused it. That is why it
 * runs after that change has committed, and why it records nothing about a
 * `targetId` that was deleted since.
 */
export async function recordActivity(
    input: RecordActivityInput,
): Promise<void> {
    try {
        const event = await db.$transaction(async (tx) => {
            // Before the target's lock, see `lockTarget`.
            const row = await tx.activityEvent.create({
                data: {
                    workspaceId: input.workspaceId,
                    kind: input.kind,
                    actorId: input.actorId ?? null,
                    subject: input.subject ?? null,
                    detail: input.detail ?? null,
                    href: input.href ?? null,
                    targetId: input.targetId ?? null,
                },
                select: ACTIVITY_SELECT,
            });
            const target = targetOf(input);
            if (!target || (await lockTarget(tx, target))) return row;
            await tx.activityEvent.delete({ where: { id: row.id } });
            return null;
        });
        if (!event) return;
        activityBus.publish(input.workspaceId, toActivityPayload(event));
    } catch (error) {
        reportError("Record activity error:", error, {
            workspaceId: input.workspaceId,
        });
    }
}

/**
 * The query that deletes every event about a task or document. Run it in the
 * same transaction as the delete and after it, so that an event being recorded
 * meanwhile is seen (see `lockTarget`) and a deleted title never outlives
 * its subject in the feed: pass `client` inside an interactive transaction.
 */
export function forgetActivity(
    workspaceId: string,
    targetId: string,
    client: Pick<Prisma.TransactionClient, "activityEvent"> = db,
) {
    return client.activityEvent.deleteMany({
        where: { workspaceId, targetId },
    });
}
