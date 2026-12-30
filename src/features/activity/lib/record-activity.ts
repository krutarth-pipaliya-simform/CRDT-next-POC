import type { ActivityKind, Prisma } from "@prisma/client";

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
    /** The task or document the event is about; see `forgetActivity`. */
    targetId?: string | null;
}

/**
 * Whether the event's task or document is still there. Locks its row, so a
 * delete waits until the event is committed and then removes it too.
 */
async function targetExists(
    tx: Prisma.TransactionClient,
    { kind, targetId }: RecordActivityInput,
): Promise<boolean> {
    if (!targetId) return true;
    const rows =
        kind === "DOCUMENT_CREATED"
            ? await tx.$queryRaw<
                  unknown[]
              >`SELECT 1 FROM "Document" WHERE "id" = ${targetId} FOR KEY SHARE`
            : await tx.$queryRaw<
                  unknown[]
              >`SELECT 1 FROM "Task" WHERE "id" = ${targetId} FOR KEY SHARE`;
    return rows.length > 0;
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
            // Before the target's lock: this locks the workspace, and deleting
            // a workspace takes the two in the same order.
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
            if (await targetExists(tx, input)) return row;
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
 * meanwhile is seen (see `targetExists`) and a deleted title never outlives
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
