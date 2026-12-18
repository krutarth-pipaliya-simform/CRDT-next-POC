import {
    checkoutBlockReason,
    hasEnded,
    isCurrentSubscription,
    isLiveStripeStatus,
    isMissingResource,
} from "@/features/billing/lib/subscription-guards";

describe("checkoutBlockReason", () => {
    it("allows a workspace that never subscribed", () => {
        expect(checkoutBlockReason(null)).toBeNull();
    });

    it("allows a Free workspace whose last subscription ended", () => {
        expect(
            checkoutBlockReason({
                plan: "FREE",
                status: "CANCELED",
                stripeSubscriptionId: "sub_old",
            }),
        ).toBeNull();
    });

    it("sends a paying workspace to switch plans", () => {
        expect(
            checkoutBlockReason({
                plan: "PRO",
                status: "ACTIVE",
                stripeSubscriptionId: "sub_1",
            }),
        ).toMatch(/Switch plans/);
    });

    it("blocks a second subscription while one is unpaid", () => {
        expect(
            checkoutBlockReason({
                plan: "PRO",
                status: "PAST_DUE",
                stripeSubscriptionId: "sub_1",
            }),
        ).toMatch(/unpaid/);
    });

    it("blocks a second subscription while one is confirming", () => {
        expect(
            checkoutBlockReason({
                plan: "PRO",
                status: "INCOMPLETE",
                stripeSubscriptionId: "sub_1",
            }),
        ).toMatch(/being confirmed/);
    });

    it("allows a row that has a customer but no subscription", () => {
        expect(
            checkoutBlockReason({
                plan: "FREE",
                status: "ACTIVE",
                stripeSubscriptionId: null,
            }),
        ).toBeNull();
    });
});

describe("isCurrentSubscription", () => {
    it("accepts any subscription when none is stored", () => {
        expect(isCurrentSubscription(null, "sub_1")).toBe(true);
        expect(
            isCurrentSubscription(
                { status: "ACTIVE", stripeSubscriptionId: null },
                "sub_1",
            ),
        ).toBe(true);
    });

    it("accepts the stored subscription", () => {
        expect(
            isCurrentSubscription(
                { status: "PAST_DUE", stripeSubscriptionId: "sub_1" },
                "sub_1",
            ),
        ).toBe(true);
    });

    it("ignores a replaced subscription while another is live", () => {
        expect(
            isCurrentSubscription(
                { status: "ACTIVE", stripeSubscriptionId: "sub_new" },
                "sub_old",
            ),
        ).toBe(false);
    });

    it("accepts a new subscription once the stored one has ended", () => {
        expect(
            isCurrentSubscription(
                { status: "CANCELED", stripeSubscriptionId: "sub_old" },
                "sub_new",
            ),
        ).toBe(true);
    });
});

describe("hasEnded", () => {
    it.each([
        ["canceled", true],
        ["incomplete_expired", true],
        ["active", false],
        ["past_due", false],
        ["unpaid", false],
        ["incomplete", false],
        ["trialing", false],
        ["paused", false],
    ] as const)("%s -> %s", (status, ended) => {
        expect(hasEnded(status)).toBe(ended);
    });
});

describe("isLiveStripeStatus", () => {
    it.each([
        ["active", true],
        ["trialing", true],
        ["past_due", true],
        ["unpaid", true],
        ["incomplete", true],
        ["incomplete_expired", false],
        ["canceled", false],
        ["paused", false],
    ] as const)("%s -> %s", (status, expected) => {
        expect(isLiveStripeStatus(status)).toBe(expected);
    });
});

describe("isMissingResource", () => {
    it("recognises Stripe's resource_missing error", () => {
        expect(isMissingResource({ code: "resource_missing" })).toBe(true);
    });

    it.each([
        null,
        undefined,
        "resource_missing",
        new Error("x"),
        { code: "card_declined" },
    ])("rejects %p", (error) => {
        expect(isMissingResource(error)).toBe(false);
    });
});
