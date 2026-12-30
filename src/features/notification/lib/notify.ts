import type { NotificationType, Prisma } from "@prisma/client";

import { queuePush } from "@/features/push/lib/send-push";
import { db } from "@/lib/db";
import { lockTarget, type EventTarget } from "@/lib/lock-target";
import { notificationBus } from "@/lib/notification-bus";
import { reportError } from "@/lib/report-error";

import { toNotificationPayload } from "./serialize";

import "server-only";

export interface NotifyInput {
    type: NotificationType;
    title: string;
    body?: string | null;
    href?: string | null;
    workspaceId: string;
    actorId?: string | null;
    /** The task or document it is about; see `forgetNotifications`. */
    target?: EventTarget;
    /** Explicit recipients. When omitted, every workspace member is notified. */
    recipientIds?: string[];
    /** Recipients to skip — typically the actor, who should not be told about their own action. */
    excludeUserIds?: string[];
}

const ACTOR_SELECT = {
    id: true,
    name: true,
    image: true,
} as const;

async function resolveRecipients(input: NotifyInput): Promise<string[]> {
    const excluded = new Set(input.excludeUserIds ?? []);

    if (input.recipientIds) {
        return Array.from(new Set(input.recipientIds)).filter(
            (userId) => userId.length > 0 && !excluded.has(userId),
        );
    }

    const members = await db.workspaceMember.findMany({
        where: { workspaceId: input.workspaceId },
        select: { userId: true },
    });

    return Array.from(new Set(members.map((member) => member.userId))).filter(
        (userId) => !excluded.has(userId),
    );
}

/** Writes the rows, unless their task or document is gone: then none. */
async function createRows(
    data: Prisma.NotificationCreateManyInput[],
    target: EventTarget | undefined,
) {
    if (!target) return db.notification.createManyAndReturn({ data });

    return db.$transaction(async (tx) => {
        // Before the target's lock, see `lockTarget`.
        const rows = await tx.notification.createManyAndReturn({ data });
        if (await lockTarget(tx, target)) return rows;
        await tx.notification.deleteMany({
            where: { id: { in: rows.map((row) => row.id) } },
        });
        return [];
    });
}

/**
 * The query that deletes every notification about a task or document, whose
 * title they quote. Like `forgetActivity`, run it in the same transaction as
 * the delete and after it, so that one being written meanwhile is seen. Open
 * bells drop the rows with the next inbox they get.
 */
export function forgetNotifications(
    workspaceId: string,
    targetId: string,
    client: Pick<Prisma.TransactionClient, "notification"> = db,
) {
    return client.notification.deleteMany({
        where: { workspaceId, targetId },
    });
}

/**
 * Persists one notification per recipient, then pushes each row onto the in-process
 * bus so any open SSE stream for that user receives it immediately, and queues a
 * system notification (Web Push) for the devices they turned that on for.
 *
 * Notification delivery is best-effort: failures are reported and swallowed so that a
 * notification problem can never fail the mutation that triggered it. Nothing is sent
 * about a `target` that was deleted since.
 */
export async function notify(input: NotifyInput): Promise<void> {
    try {
        const recipientIds = await resolveRecipients(input);
        if (recipientIds.length === 0) return;

        const actor = input.actorId
            ? await db.user.findUnique({
                  where: { id: input.actorId },
                  select: ACTOR_SELECT,
              })
            : null;

        const data = recipientIds.map((recipientId) => ({
            type: input.type,
            title: input.title,
            body: input.body ?? null,
            href: input.href ?? null,
            workspaceId: input.workspaceId,
            actorId: input.actorId ?? null,
            recipientId,
            targetId: input.target?.id ?? null,
        }));
        const created = await createRows(data, input.target);

        created.forEach((notification) => {
            notificationBus.publish(
                notification.recipientId,
                toNotificationPayload({ ...notification, actor }),
            );
        });

        queuePush(created);
    } catch (error) {
        reportError("[notification] dispatch failed", error, {
            workspaceId: input.workspaceId,
        });
    }
}
