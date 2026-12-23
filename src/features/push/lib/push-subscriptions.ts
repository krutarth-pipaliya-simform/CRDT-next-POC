import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

import type { PushSubscriptionInput } from "../schemas";

import "server-only";

/** Browsers one person can have on at once; the longest unused goes first. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10;

/**
 * Registers a browser for `userId`. The endpoint is unique, so when another
 * account used this browser before, the row moves and that account stops
 * being delivered here. That needs the keys the row already has, which only
 * that browser knows: an endpoint that leaked is not enough to take someone's
 * notifications away. Returns false when the keys do not match.
 */
export async function savePushSubscription(
    userId: string,
    { endpoint, keys }: PushSubscriptionInput,
): Promise<boolean> {
    const values = {
        userId,
        p256dh: keys.p256dh,
        auth: keys.auth,
        lastSeenAt: new Date(),
    };
    // One conditional write, so two requests cannot both pass a check first.
    const claim = async () => {
        const { count } = await db.pushSubscription.updateMany({
            where: {
                endpoint,
                OR: [{ userId }, { p256dh: keys.p256dh, auth: keys.auth }],
            },
            data: values,
        });
        return count > 0;
    };

    if (!(await claim())) {
        try {
            await db.pushSubscription.create({ data: { endpoint, ...values } });
        } catch (error) {
            // P2002: the row exists after all. Either it was created a moment
            // ago by this same browser, or its keys are not these.
            const exists =
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === "P2002";
            if (!exists) throw error;
            if (!(await claim())) return false;
        }
    }

    const surplus = await db.pushSubscription.findMany({
        where: { userId },
        orderBy: { lastSeenAt: "desc" },
        skip: MAX_SUBSCRIPTIONS_PER_USER,
        select: { id: true },
    });
    if (surplus.length > 0) {
        await db.pushSubscription.deleteMany({
            where: { id: { in: surplus.map(({ id }) => id) } },
        });
    }
    return true;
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
 * Follows a browser that replaced its subscription; false if it was not ours.
 * Safe to repeat: the browser retries when it did not hear the answer.
 */
export async function rotatePushSubscription(
    userId: string,
    oldEndpoint: string,
    subscription: PushSubscriptionInput,
): Promise<boolean> {
    if (!(await touchPushSubscription(userId, oldEndpoint))) {
        return touchPushSubscription(userId, subscription.endpoint);
    }

    if (!(await savePushSubscription(userId, subscription))) return false;
    if (subscription.endpoint !== oldEndpoint) {
        await removePushSubscription(userId, oldEndpoint);
    }
    return true;
}
