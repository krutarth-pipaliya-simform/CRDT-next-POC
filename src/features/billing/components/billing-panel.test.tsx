/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { createCheckoutSessionAction } from "@/features/billing/actions/create-checkout-session";
import { createPortalSessionAction } from "@/features/billing/actions/create-portal-session";
import {
    BillingPanel,
    type BillingPanelProps,
} from "@/features/billing/components/billing-panel";
import type { WorkspaceSubscription } from "@/features/billing/types";

jest.mock("@/features/billing/actions/change-subscription-plan", () => ({
    changeSubscriptionPlanAction: jest.fn(),
}));
jest.mock("@/features/billing/actions/create-checkout-session", () => ({
    createCheckoutSessionAction: jest.fn(),
}));
jest.mock("@/features/billing/actions/create-portal-session", () => ({
    createPortalSessionAction: jest.fn(),
}));
jest.mock("@/features/billing/actions/set-cancel-at-period-end", () => ({
    setCancelAtPeriodEndAction: jest.fn(),
}));

function renderPanel(
    subscription: Partial<WorkspaceSubscription>,
    props: Partial<BillingPanelProps> = {},
) {
    render(
        <BillingPanel
            workspaceId="ws1"
            workspaceName="Acme"
            stripeConfigured
            enterpriseConfigured
            checkoutOutcome={null}
            subscription={{
                plan: "PRO",
                effectivePlan: "FREE",
                status: "ACTIVE",
                cancelAtPeriodEnd: false,
                currentPeriodEnd: new Date("2027-01-11T00:00:00Z"),
                hasStripeCustomer: true,
                hasStripeSubscription: true,
                ...subscription,
            }}
            {...props}
        />,
    );
}

const upgradeButtons = () =>
    screen.queryAllByRole("button", { name: /Upgrade/ });

describe("BillingPanel", () => {
    it.each([
        ["PRO", "Pro"],
        ["ENTERPRISE", "Enterprise"],
    ] as const)(
        "names the unpaid %s plan and offers only to pay for it",
        async (plan, name) => {
            jest.mocked(createPortalSessionAction).mockResolvedValue({
                success: false,
                error: "portal answered",
            });
            renderPanel({ plan, status: "PAST_DUE" });

            const band = screen.getByTestId("current-plan");
            expect(band).toHaveTextContent(`Acme is on ${name}`);
            expect(band).toHaveTextContent("Payment past due");
            expect(band).toHaveTextContent(`The last ${name} payment failed`);
            expect(upgradeButtons()).toHaveLength(0);
            expect(
                screen.getByTestId(`plan-card-${plan.toLowerCase()}`),
            ).toHaveTextContent("Current plan");

            fireEvent.click(
                screen.getByRole("button", { name: "Pay in Manage billing" }),
            );
            await waitFor(() =>
                expect(createPortalSessionAction).toHaveBeenCalledWith({
                    workspaceId: "ws1",
                }),
            );
            expect(await screen.findByText("portal answered")).toBeVisible();
            expect(createCheckoutSessionAction).not.toHaveBeenCalled();
        },
    );

    it("keeps an unfinished first payment on Free and offers to finish it", () => {
        renderPanel({ status: "INCOMPLETE", currentPeriodEnd: null });

        const band = screen.getByTestId("current-plan");
        expect(band).toHaveTextContent("Acme is on Free");
        expect(band).toHaveTextContent("Pro · Awaiting payment confirmation");
        expect(upgradeButtons()).toHaveLength(0);
        expect(
            screen.getByRole("button", { name: "Finish in Manage billing" }),
        ).toBeEnabled();
    });

    it("lets a cancelling plan be kept or switched", () => {
        renderPanel({ effectivePlan: "PRO", cancelAtPeriodEnd: true });

        expect(screen.getByTestId("current-plan")).toHaveTextContent(
            "Acme is on Pro",
        );
        expect(screen.getByRole("button", { name: "Keep Pro" })).toBeEnabled();
        expect(
            screen.getByRole("button", { name: "Upgrade to Enterprise" }),
        ).toBeEnabled();
    });

    it("says so and disables every action while Stripe is not configured", () => {
        renderPanel({ effectivePlan: "PRO" }, { stripeConfigured: false });

        expect(screen.getByTestId("stripe-unconfigured")).toHaveTextContent(
            "Stripe is not configured",
        );
        for (const name of [
            "Upgrade to Enterprise",
            "Manage billing",
            "Cancel plan",
        ]) {
            expect(screen.getByRole("button", { name })).toBeDisabled();
        }
    });

    it("offers checkout again once the subscription has ended", () => {
        renderPanel({ plan: "FREE", status: "CANCELED" });

        // One in the band, one on each paid plan card.
        expect(upgradeButtons()).toHaveLength(3);
        expect(
            screen.getByRole("button", { name: "Manage billing" }),
        ).toBeEnabled();
    });
});

describe("the message after checkout", () => {
    const message = () => screen.queryByTestId("checkout-success");
    const FREE = {
        plan: "FREE",
        effectivePlan: "FREE",
        hasStripeSubscription: false,
    } as const;
    const back = { checkoutOutcome: "success", checkoutPlan: "PRO" } as const;

    it("waits for Stripe while nothing is stored yet", () => {
        renderPanel(FREE, back);
        expect(message()).toHaveTextContent(
            "Checkout is complete. The Pro plan activates as soon as Stripe confirms the subscription. Reload the page if this message stays.",
        );
    });

    it("does not need the plan in the address to wait", () => {
        renderPanel(FREE, { ...back, checkoutPlan: null });
        expect(message()).toHaveTextContent(
            "The new plan activates as soon as Stripe confirms",
        );
    });

    it.each(["ACTIVE", "TRIALING"] as const)(
        "says that the plan is active when it is %s",
        (status) => {
            renderPanel({ effectivePlan: "PRO", status }, back);
            expect(message()).toHaveTextContent(
                /^Checkout is complete\. The Pro plan is active\.$/,
            );
        },
    );

    it("names the active plan when the address does not", () => {
        renderPanel(
            { plan: "ENTERPRISE", effectivePlan: "ENTERPRISE" },
            { ...back, checkoutPlan: null },
        );
        expect(message()).toHaveTextContent("The Enterprise plan is active.");
    });

    it.each([
        [
            "moved to another plan",
            { plan: "ENTERPRISE", effectivePlan: "ENTERPRISE" },
        ],
        ["failed to pay a renewal", { status: "PAST_DUE" }],
        // The plan band asks the admin to finish it.
        ["an unfinished first payment", { plan: "PRO", status: "INCOMPLETE" }],
    ] as const)(
        "is not shown once the workspace has %s",
        (_case, subscription) => {
            renderPanel(subscription, back);
            expect(message()).not.toBeInTheDocument();
        },
    );

    // The same row before a second purchase is confirmed and after the first
    // one has ended, so the message has to be true of both.
    it("claims no payment when an earlier plan has ended", () => {
        renderPanel({ ...FREE, status: "CANCELED" }, back);
        expect(message()).toHaveTextContent(
            /^If you have just paid, the Pro plan activates as soon as Stripe confirms/,
        );
    });
});
