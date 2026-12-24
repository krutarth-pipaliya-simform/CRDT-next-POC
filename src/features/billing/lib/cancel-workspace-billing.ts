import type { Subscription } from "@prisma/client";
import type Stripe from "stripe";

import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { getStripeContext } from "@/lib/stripe";

import {
    hasEnded,
    isMissingResource,
    stripeErrorDetails,
} from "./subscription-guards";

import "server-only";

export type CancelWorkspaceBillingResult =
    | { success: true; cancelledPlan: boolean }
    | {
          success: false;
          error: string;
          /** Refused only because Stripe has no record of the stored plan. */
          planUnknown?: true;
      };

/** Someone is waiting for the deletion, so do not wait minutes for Stripe. */
const QUICK: Stripe.RequestOptions = { timeout: 10_000, maxNetworkRetries: 1 };

/** Ends one subscription now, unrefunded. One that has already ended is fine. */
export async function cancelSubscriptionNow(
    stripe: Stripe,
    subscriptionId: string,
): Promise<void> {
    try {
        await stripe.subscriptions.cancel(
            subscriptionId,
            { prorate: false, invoice_now: false },
            QUICK,
        );
    } catch (error) {
        // Stripe also answers "missing" for one that is already cancelled.
        if (!isMissingResource(error)) throw error;
    }
}

/** What Stripe answers, or `null` if it does not know the object asked about. */
async function unlessMissing<T>(request: Promise<T>): Promise<T | null> {
    try {
        return await request;
    } catch (error) {
        if (isMissingResource(error)) return null;
        throw error;
    }
}

async function readAll<T>(pages: AsyncIterable<T>): Promise<T[]> {
    const items: T[] = [];
    for await (const item of pages) items.push(item);
    return items;
}

/** Closes a checkout so it can no longer be paid. */
async function closeCheckout(stripe: Stripe, sessionId: string) {
    try {
        await stripe.checkout.sessions.expire(sessionId, {}, QUICK);
    } catch (error) {
        // Paid or expired since it was listed? Stripe has no error code for
        // that, so look.
        if (stripeErrorDetails(error).type !== "StripeInvalidRequestError") {
            throw error;
        }
        const session = await stripe.checkout.sessions.retrieve(
            sessionId,
            {},
            QUICK,
        );
        if (session.status === "open") throw error;
    }
}

/** False for something that says it was bought for another workspace. */
function isForWorkspace(
    workspaceId: string,
    { metadata }: { metadata: Stripe.Metadata | null },
): boolean {
    return !metadata?.workspaceId || metadata.workspaceId === workspaceId;
}

/**
 * Closes the customer's open checkouts, then returns all its subscriptions,
 * or `null` if Stripe does not know the customer. In this order, a checkout
 * paid before it could be closed is among the subscriptions.
 */
async function closeCheckoutsAndList(
    stripe: Stripe,
    workspaceId: string,
    customer: string,
): Promise<Stripe.Subscription[] | null> {
    // Without a customer these calls list the whole Stripe account.
    if (!customer) throw new Error("A Stripe customer id is required");
    const isOfCustomer = (item: { customer: string | { id: string } | null }) =>
        (typeof item.customer === "string"
            ? item.customer
            : item.customer?.id) === customer;

    const checkouts = await unlessMissing(
        readAll(
            stripe.checkout.sessions.list(
                { customer, status: "open", limit: 100 },
                QUICK,
            ),
        ),
    );
    for (const checkout of checkouts ?? []) {
        if (isOfCustomer(checkout) && isForWorkspace(workspaceId, checkout)) {
            await closeCheckout(stripe, checkout.id);
        }
    }

    const subscriptions = await unlessMissing(
        readAll(
            stripe.subscriptions.list(
                { customer, status: "all", limit: 100 },
                QUICK,
            ),
        ),
    );
    return subscriptions?.filter(isOfCustomer) ?? null;
}

/** The ones to cancel. Another workspace's are left alone and reported. */
function liveOfWorkspace(
    workspaceId: string,
    subscriptions: Stripe.Subscription[],
): string[] {
    // Not a list of live statuses: a status added later must count as live.
    const live = subscriptions.filter(({ status }) => !hasEnded(status));
    for (const subscription of live) {
        if (isForWorkspace(workspaceId, subscription)) continue;
        reportError(
            "[billing] a deleted workspace's Stripe customer has another workspace's subscription; it was not cancelled",
            new Error(`${subscription.id} is not of workspace ${workspaceId}`),
            { workspaceId },
        );
    }
    return live
        .filter((subscription) => isForWorkspace(workspaceId, subscription))
        .map(({ id }) => id);
}

/**
 * Stops everything that could charge for a workspace about to be deleted.
 * Deleting it removes the only record of its Stripe ids, so the caller must
 * not delete unless this succeeds, and calls `cancelLateBilling` afterwards.
 *
 * All of the stored customer's live subscriptions are cancelled: also a
 * duplicate, and one just paid for whose webhook is still on the way. A
 * duplicate under a second customer, possible before checkouts shared one, is
 * unknown here; the webhook reported it when it was paid. Safe to call again
 * after a partial failure.
 *
 * With `acceptUnknownPlan`, a plan Stripe has no record of does not stop the
 * deletion: its data there was wiped, or the keys now belong to another
 * account, and no webhook will ever settle the row.
 */
export async function cancelWorkspaceBilling(
    workspaceId: string,
    { acceptUnknownPlan = false }: { acceptUnknownPlan?: boolean } = {},
): Promise<CancelWorkspaceBillingResult> {
    const row = await db.subscription.findUnique({ where: { workspaceId } });
    const customer = row?.stripeCustomerId;
    // `CANCELED` alone may be a paused subscription, which can bill again; one
    // that ended is also back on Free.
    const storedId =
        row?.status === "CANCELED" && row.plan === "FREE"
            ? null
            : row?.stripeSubscriptionId;
    if (!customer && !storedId) return { success: true, cancelledPlan: false };

    const stripeContext = getStripeContext();
    if (!stripeContext.success) {
        if (!storedId) return { success: true, cancelledPlan: false };
        return {
            success: false,
            error: "This workspace has a paid plan, but billing is not set up on this server, so the plan cannot be cancelled. Nothing was deleted.",
        };
    }
    const { stripe } = stripeContext.data;

    let cancelling = false;
    let cancelledPlan = false;
    try {
        const ofCustomer = customer
            ? await closeCheckoutsAndList(stripe, workspaceId, customer)
            : null;
        const found = ofCustomer ?? [];
        if (customer && !ofCustomer && !storedId) {
            // No plan is stored, so this does not stop the deletion.
            reportError(
                "[billing] deleting a Free workspace whose Stripe customer Stripe does not know; check that nothing is being charged",
                new Error(`${customer} of workspace ${workspaceId}`),
                { workspaceId },
            );
        }

        // Not of the stored customer: two first checkouts at once could once
        // leave a subscription beside the customer of the other.
        if (storedId && !found.some(({ id }) => id === storedId)) {
            const stored = await unlessMissing(
                stripe.subscriptions.retrieve(storedId, {}, QUICK),
            );
            if (stored) {
                found.push(stored);
            } else if (!ofCustomer) {
                // Not "already ended": these may be another Stripe account's
                // keys, and the plan may be live in the right one.
                reportError(
                    acceptUnknownPlan
                        ? "[billing] deleting a paid workspace Stripe has no record of, as confirmed; check that nothing is still being charged"
                        : "[billing] Stripe knows neither the customer nor the subscription of a paid workspace; check the Stripe keys",
                    new Error(
                        `${storedId} of ${customer ?? "no stored customer"}, workspace ${workspaceId}`,
                    ),
                    { workspaceId },
                );
                if (!acceptUnknownPlan) {
                    return {
                        success: false,
                        planUnknown: true,
                        error: "Nothing was deleted. Stripe has no record of this plan. If you delete the workspace anyway, check in Stripe that nothing is still being charged.",
                    };
                }
            }
        }

        for (const id of liveOfWorkspace(workspaceId, found)) {
            cancelling = true;
            await cancelSubscriptionNow(stripe, id);
            cancelledPlan = true;
        }
        return { success: true, cancelledPlan };
    } catch (error) {
        reportError("[billing] cancelling before deletion failed", error, {
            workspaceId,
        });
        const mayHaveEnded = cancelledPlan || (cancelling && !isRefusal(error));
        const unreachable =
            stripeErrorDetails(error).type === "StripeConnectionError";
        return {
            success: false,
            error: [
                unreachable
                    ? "We could not reach Stripe to stop this workspace's billing."
                    : "Stripe did not let us stop this workspace's billing.",
                mayHaveEnded
                    ? "The workspace was not deleted, but its paid plan may already have ended."
                    : "Nothing was deleted.",
                unreachable
                    ? "Try again in a few minutes."
                    : "Try again, or cancel the plan in Manage Billing first.",
            ].join(" "),
        };
    }
}

/** Whether Stripe answered no, so that nothing changed there. */
function isRefusal(error: unknown): boolean {
    const { statusCode } = stripeErrorDetails(error);
    return statusCode !== undefined && statusCode >= 400 && statusCode < 500;
}

/**
 * The same once more, right after the workspace was deleted. A checkout paid
 * between the first look and the delete was written to the row by its webhook,
 * and went with it. `row` is the billing row as it was deleted. The workspace
 * is gone, so a failure is reported and never thrown.
 */
export async function cancelLateBilling(
    workspaceId: string,
    row: Pick<Subscription, "stripeCustomerId"> | null,
): Promise<void> {
    const customer = row?.stripeCustomerId;
    if (!customer) return;
    const stripeContext = getStripeContext();
    if (!stripeContext.success) return;
    const { stripe } = stripeContext.data;

    try {
        const late = liveOfWorkspace(
            workspaceId,
            (await closeCheckoutsAndList(stripe, workspaceId, customer)) ?? [],
        );
        for (const id of late) {
            // Reported first: the webhook says nothing about one that ended.
            reportError(
                "[billing] checkout paid while its workspace was being deleted; cancelling its subscription, refund the payment in Stripe",
                new Error(`${id} for workspace ${workspaceId}`),
                { workspaceId },
            );
            await cancelSubscriptionNow(stripe, id);
        }
    } catch (error) {
        reportError(
            "[billing] could not check a deleted workspace's billing; look for a live subscription of the customer in Stripe",
            error,
            { workspaceId, extra: { customer } },
        );
    }
}
