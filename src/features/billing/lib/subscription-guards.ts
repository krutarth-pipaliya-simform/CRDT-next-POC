import type { Subscription } from "@prisma/client";
import type Stripe from "stripe";

/**
 * For calls someone is waiting on: the SDK's defaults can take minutes. Its
 * own retry is safe: an update repeats its idempotency key, and cancelling
 * twice does nothing more.
 */
export const QUICK_STRIPE_CALL: Stripe.RequestOptions = {
    timeout: 10_000,
    maxNetworkRetries: 1,
};

type StoredSubscription = Pick<
    Subscription,
    "plan" | "status" | "stripeSubscriptionId"
>;

/**
 * Why a workspace may not start a new Checkout, or `null` when it may.
 *
 * Checkout creates a second Stripe subscription, so it is only for a
 * workspace with no live one: a paying workspace switches plan in place, and
 * a workspace whose subscription is unpaid or still confirming must settle
 * that one first, or it would be billed twice.
 */
export function checkoutBlockReason(
    existing: StoredSubscription | null,
): string | null {
    if (!existing) return null;

    if (
        existing.plan !== "FREE" &&
        (existing.status === "ACTIVE" || existing.status === "TRIALING")
    ) {
        return "This workspace already has a paid plan. Switch plans instead.";
    }
    if (!existing.stripeSubscriptionId) return null;

    if (existing.status === "PAST_DUE") {
        return "This workspace has an unpaid subscription. Update the card in Manage Billing, or cancel the plan, before starting a new one.";
    }
    if (existing.status === "INCOMPLETE") {
        return "A payment for this workspace is still being confirmed. Finish it in Manage Billing, or try again once it expires.";
    }
    return null;
}

/**
 * Whether a subscription event may write the workspace's row. Only the
 * workspace's current subscription may, so a late event about a replaced
 * one cannot downgrade the plan that replaced it. With no live subscription
 * stored (none yet, or the last one ended) any subscription of the workspace
 * may.
 */
export function isCurrentSubscription(
    stored: Pick<Subscription, "status" | "stripeSubscriptionId"> | null,
    incomingId: string,
): boolean {
    if (!stored?.stripeSubscriptionId) return true;
    if (stored.stripeSubscriptionId === incomingId) return true;
    return stored.status === "CANCELED";
}

/** Stripe statuses after which a subscription never bills again. */
export function hasEnded(status: Stripe.Subscription.Status): boolean {
    return status === "canceled" || status === "incomplete_expired";
}

/**
 * Stripe statuses of a subscription that bills, or may bill again (its first
 * payment settling, or a paused one resuming). A customer with one of these
 * must not start another.
 */
export function isLiveStripeStatus(
    status: Stripe.Subscription.Status,
): boolean {
    return (
        status === "active" ||
        status === "trialing" ||
        status === "past_due" ||
        status === "unpaid" ||
        status === "incomplete" ||
        status === "paused"
    );
}

/** Whether a Stripe API error says the object does not exist. */
export function isMissingResource(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "resource_missing"
    );
}

/** Whether it says so about the customer, not about a price, for example. */
export function isMissingCustomer(error: unknown): boolean {
    return (
        isMissingResource(error) &&
        (error as { param?: unknown }).param === "customer"
    );
}

/**
 * What kind of Stripe error this is, by its fields. `instanceof` is not
 * reliable: the client is shared across the server, and Next gives routes and
 * Server Actions separate copies of the SDK, each with its own classes.
 */
export function stripeErrorDetails(error: unknown): {
    type?: string;
    statusCode?: number;
} {
    if (typeof error !== "object" || error === null) return {};
    const { type, statusCode } = error as Record<string, unknown>;
    return {
        type: typeof type === "string" ? type : undefined,
        statusCode: typeof statusCode === "number" ? statusCode : undefined,
    };
}

/**
 * Whether Stripe answered no, so that nothing changed there. Not for 409 and
 * 429: the SDK's retry of a call that took too long gets those while Stripe
 * is still applying the first one.
 */
export function isRefusal(error: unknown): boolean {
    const { statusCode } = stripeErrorDetails(error);
    return (
        statusCode !== undefined &&
        statusCode >= 400 &&
        statusCode < 500 &&
        statusCode !== 409 &&
        statusCode !== 429
    );
}
