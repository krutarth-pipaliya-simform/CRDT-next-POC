import type { WorkspaceSubscription } from "../types";

export interface OutstandingPayment {
    /** The plan being billed, which `effectivePlan` hides by reading Free. */
    plan: WorkspaceSubscription["plan"];
    /** A renewal that failed, or a first payment that never completed. */
    kind: "renewal" | "first";
}

/**
 * The payment a workspace must settle before it can buy anything else, or
 * `null`. This is the billing page's view of the unpaid and confirming cases
 * of `checkoutBlockReason`: while it returns a payment the server refuses
 * every checkout, so the page must not offer one.
 */
export function outstandingPayment(
    subscription: Pick<
        WorkspaceSubscription,
        "plan" | "status" | "hasStripeSubscription"
    >,
): OutstandingPayment | null {
    if (!subscription.hasStripeSubscription) return null;

    switch (subscription.status) {
        case "PAST_DUE":
            return { plan: subscription.plan, kind: "renewal" };
        case "INCOMPLETE":
            return { plan: subscription.plan, kind: "first" };
        default:
            return null;
    }
}
