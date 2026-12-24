import { Prisma, type SubscriptionStatus } from "@prisma/client";
import type Stripe from "stripe";

import { db } from "@/lib/db";
import { planForPriceId } from "@/lib/stripe";

import "server-only";

/**
 * The slice of a Stripe subscription this module reads. A real
 * `Stripe.Subscription` satisfies it; naming the slice keeps tests honest
 * without hand-building the 40-field SDK type.
 */
export type SyncableSubscription = Pick<
    Stripe.Subscription,
    "id" | "status" | "customer" | "cancel_at_period_end" | "cancel_at"
> & {
    items: {
        data: Array<{
            price?: { id: string };
            current_period_end?: number;
        }>;
    };
};

/**
 * Stripe's subscription lifecycle collapsed onto the statuses this app reasons
 * about. Anything terminal reads as `CANCELED` so entitlement checks stay binary.
 */
function mapStatus(status: Stripe.Subscription.Status): SubscriptionStatus {
    switch (status) {
        case "active":
            return "ACTIVE";
        case "trialing":
            return "TRIALING";
        case "past_due":
        case "unpaid":
            return "PAST_DUE";
        case "incomplete":
            return "INCOMPLETE";
        default:
            // canceled, incomplete_expired, paused
            return "CANCELED";
    }
}

function resolveCustomerId(
    customer: Stripe.Subscription["customer"],
): string | null {
    return typeof customer === "string" ? customer : (customer?.id ?? null);
}

/**
 * The billing period moved onto subscription items in the 2025+ API versions, so
 * the renewal date is read from the first item rather than the subscription.
 */
function resolvePeriodEnd(subscription: SyncableSubscription): Date | null {
    const periodEnd = subscription.items.data[0]?.current_period_end;
    return typeof periodEnd === "number" ? new Date(periodEnd * 1000) : null;
}

/**
 * Whether the subscription is scheduled to end rather than renew.
 *
 * A cancellation booked through the billing portal arrives as a `cancel_at`
 * timestamp with `cancel_at_period_end` still false, so reading the boolean
 * alone would show "renews" on a subscription that is on its way out.
 */
function resolveCancelAtPeriodEnd(subscription: SyncableSubscription): boolean {
    return subscription.cancel_at_period_end || subscription.cancel_at !== null;
}

/** The `Subscription` columns a Stripe subscription projects onto. */
function subscriptionData(subscription: SyncableSubscription) {
    const stripePriceId = subscription.items.data[0]?.price?.id ?? null;
    return {
        plan: planForPriceId(stripePriceId),
        status: mapStatus(subscription.status),
        stripeCustomerId: resolveCustomerId(subscription.customer),
        stripeSubscriptionId: subscription.id,
        stripePriceId,
        cancelAtPeriodEnd: resolveCancelAtPeriodEnd(subscription),
        currentPeriodEnd: resolvePeriodEnd(subscription),
    };
}

/** Equal for two readings of a subscription that would be written alike. */
export function subscriptionFingerprint(
    subscription: SyncableSubscription,
): string {
    return JSON.stringify([
        subscription.status,
        subscriptionData(subscription),
    ]);
}

/**
 * Write a Stripe subscription onto the workspace it belongs to. Used by every
 * webhook branch so checkout, renewal and cancellation all converge on one shape.
 */
export async function syncSubscriptionToWorkspace(
    workspaceId: string,
    subscription: SyncableSubscription,
): Promise<void> {
    const data = subscriptionData(subscription);

    await db.subscription.upsert({
        where: { workspaceId },
        create: { workspaceId, ...data },
        update: data,
    });
}

/**
 * Like `syncSubscriptionToWorkspace`, but only while this subscription is the
 * workspace's current one: none stored, the same id, or the stored one has
 * ended. The check and the write are one statement, so two webhook events
 * for different subscriptions arriving together cannot both win. Returns
 * whether it wrote.
 */
export async function syncSubscriptionIfCurrent(
    workspaceId: string,
    subscription: SyncableSubscription,
): Promise<boolean> {
    const data = subscriptionData(subscription);

    const updateIfCurrent = async () =>
        (
            await db.subscription.updateMany({
                where: {
                    workspaceId,
                    OR: [
                        { stripeSubscriptionId: subscription.id },
                        { stripeSubscriptionId: null },
                        { status: "CANCELED" },
                    ],
                },
                data,
            })
        ).count > 0;

    if (await updateIfCurrent()) return true;

    try {
        await db.subscription.create({ data: { workspaceId, ...data } });
        return true;
    } catch (error) {
        if (
            !(error instanceof Prisma.PrismaClientKnownRequestError) ||
            error.code !== "P2002"
        ) {
            throw error;
        }
        // The row exists: another live subscription owns it, or a
        // concurrent event about this same subscription created it first.
        return updateIfCurrent();
    }
}

/**
 * Drop a workspace back to Free because Stripe no longer has its
 * subscription at all (deleted test data), so there is no object to read a
 * period end from. Only the row of that subscription is touched.
 */
export async function markSubscriptionGone(
    workspaceId: string,
    subscriptionId: string,
): Promise<void> {
    await db.subscription.updateMany({
        where: { workspaceId, stripeSubscriptionId: subscriptionId },
        data: { plan: "FREE", status: "CANCELED", cancelAtPeriodEnd: false },
    });
}

/**
 * Drop a workspace back to Free. Called when Stripe reports the subscription is
 * gone, so the workspace keeps a row (and its customer id) but loses entitlement.
 */
export async function downgradeWorkspaceToFree(
    workspaceId: string,
    subscription: SyncableSubscription,
): Promise<void> {
    // Only the subscription that ended may downgrade: a late event about a
    // replaced one must not touch its successor.
    await db.subscription.updateMany({
        where: { workspaceId, stripeSubscriptionId: subscription.id },
        data: {
            plan: "FREE",
            status: "CANCELED",
            cancelAtPeriodEnd: false,
            currentPeriodEnd: resolvePeriodEnd(subscription),
        },
    });
}
