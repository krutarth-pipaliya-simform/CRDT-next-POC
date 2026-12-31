import type { Prisma } from "@prisma/client";
import type { Session } from "next-auth";

import { lockUserAtVersion } from "@/features/auth/lib/lock-user";
import { db } from "@/lib/db";

import type { PushSubscriptionInput } from "../schemas";

import "server-only";

/** Browsers one person can have on at once; the longest unused goes first. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10;

/** `not_yours`: the endpoint belongs to another account or browser. */
export type SavePushResult = "saved" | "not_yours" | "session_ended";

/**
 * Registers a browser for the session's user, unless that session has ended:
 * the check of a session can be a minute old, and one that ended since must not
 * leave a browser behind that goes on receiving notifications.
 *
 * The endpoint is unique, so when another account used this browser before, the
 * row moves and that account stops being delivered here. That needs the keys the row already has, which only
 * that browser knows: an endpoint that leaked is not enough to take someone's
 * notifications away.
 */
export async function savePushSubscription(
    session: Session,
    { endpoint, keys }: PushSubscriptionInput,
): Promise<SavePushResult> {
    return db.$transaction(
        async (tx) => {
            const { id } = session.user;
            const version = session.sessionVersion ?? 0;
            return (await lockUserAtVersion(tx, id, version))
                ? store(tx, id, { endpoint, keys })
                : "session_ended";
        },
        { isolationLevel: "ReadCommitted" },
    );
}

async function store(
    tx: Prisma.TransactionClient,
    userId: string,
    { endpoint, keys }: PushSubscriptionInput,
): Promise<SavePushResult> {
    const values = {
        userId,
        p256dh: keys.p256dh,
        auth: keys.auth,
        lastSeenAt: new Date(),
    };
    // One conditional write, so two requests cannot both pass a check first.
    const claim = async () => {
        const { count } = await tx.pushSubscription.updateMany({
            where: {
                endpoint,
                OR: [{ userId }, { p256dh: keys.p256dh, auth: keys.auth }],
            },
            data: values,
        });
        return count > 0;
    };

    if (!(await claim())) {
        // Skipping, because a duplicate error would end the transaction.
        const { count } = await tx.pushSubscription.createMany({
            data: [{ endpoint, ...values }],
            skipDuplicates: true,
        });
        // The row exists after all. Either it was created a moment ago by this
        // same browser, or its keys are not these.
        if (count === 0 && !(await claim())) return "not_yours";
    }

    const surplus = await tx.pushSubscription.findMany({
        where: { userId },
        orderBy: { lastSeenAt: "desc" },
        skip: MAX_SUBSCRIPTIONS_PER_USER,
        select: { id: true },
    });
    if (surplus.length > 0) {
        await tx.pushSubscription.deleteMany({
            where: { id: { in: surplus.map(({ id }) => id) } },
        });
    }
    return "saved";
}

/** Only the owner's own row: an endpoint alone does not let you remove it. */
export async function removePushSubscription(
    userId: string,
    endpoint: string,
): Promise<void> {
    await db.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

/** Marks the browser as in use, and says whether it belongs to `userId`. */
export async function touchPushSubscription(
    userId: string,
    endpoint: string,
): Promise<boolean> {
    const { count } = await db.pushSubscription.updateMany({
        where: { userId, endpoint },
        data: { lastSeenAt: new Date() },
    });
    return count > 0;
}

/**
 * Follows a browser that replaced its subscription.
 * Safe to repeat: the browser retries when it did not hear the answer.
 */
export async function rotatePushSubscription(
    session: Session,
    oldEndpoint: string,
    subscription: PushSubscriptionInput,
): Promise<SavePushResult> {
    const userId = session.user.id;
    if (!(await touchPushSubscription(userId, oldEndpoint))) {
        return (await touchPushSubscription(userId, subscription.endpoint))
            ? "saved"
            : "not_yours";
    }

    const result = await savePushSubscription(session, subscription);
    if (result === "saved" && subscription.endpoint !== oldEndpoint) {
        await removePushSubscription(userId, oldEndpoint);
    }
    return result;
}
