import { outstandingPayment } from "@/features/billing/lib/outstanding-payment";
import { checkoutBlockReason } from "@/features/billing/lib/subscription-guards";
import type { SubscriptionStatusValue } from "@/schemas/billing";

describe("outstandingPayment", () => {
    it("names the billed plan of a failed renewal", () => {
        expect(
            outstandingPayment({
                plan: "ENTERPRISE",
                status: "PAST_DUE",
                hasStripeSubscription: true,
            }),
        ).toEqual({ plan: "ENTERPRISE", kind: "renewal" });
    });

    it("names the plan whose first payment is not finished", () => {
        expect(
            outstandingPayment({
                plan: "PRO",
                status: "INCOMPLETE",
                hasStripeSubscription: true,
            }),
        ).toEqual({ plan: "PRO", kind: "first" });
    });

    // The page may offer checkout to a workspace that reads as Free exactly
    // when the server accepts it.
    it.each<[SubscriptionStatusValue, boolean]>([
        ["PAST_DUE", true],
        ["PAST_DUE", false],
        ["INCOMPLETE", true],
        ["INCOMPLETE", false],
        ["CANCELED", true],
        ["CANCELED", false],
    ])(
        "agrees with the checkout guard for %s (Stripe subscription: %s)",
        (status, hasStripeSubscription) => {
            const blocked = checkoutBlockReason({
                plan: "PRO",
                status,
                stripeSubscriptionId: hasStripeSubscription ? "sub_1" : null,
            });
            const outstanding = outstandingPayment({
                plan: "PRO",
                status,
                hasStripeSubscription,
            });
            expect(outstanding !== null).toBe(blocked !== null);
        },
    );
});
