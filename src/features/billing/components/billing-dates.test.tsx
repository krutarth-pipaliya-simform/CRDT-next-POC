/**
 * @jest-environment ./jest.timezone-environment.mjs
 */
import { render, screen } from "@testing-library/react";

import { BillingHistory } from "@/features/billing/components/billing-history";
import { BillingPanel } from "@/features/billing/components/billing-panel";

jest.mock("@/features/billing/actions/change-subscription-plan", () => ({}));
jest.mock("@/features/billing/actions/create-checkout-session", () => ({}));
jest.mock("@/features/billing/actions/create-portal-session", () => ({}));
jest.mock("@/features/billing/actions/set-cancel-at-period-end", () => ({}));

declare const setTimeZone: (zone: string) => void;

afterEach(() => setTimeZone("UTC"));

// The panel is rendered by the server and again by the browser: a different
// day in each is a hydration error.
it.each(["UTC", "Asia/Kolkata", "America/New_York"])(
    "shows the same billing days in %s",
    (zone) => {
        setTimeZone(zone);
        const late = new Date("2026-12-31T20:00:00Z");
        const early = new Date("2026-12-01T02:00:00Z");
        render(
            <>
                <BillingPanel
                    workspaceId="w1"
                    stripeConfigured
                    checkoutOutcome={null}
                    subscription={{
                        plan: "PRO",
                        effectivePlan: "PRO",
                        status: "ACTIVE",
                        cancelAtPeriodEnd: false,
                        currentPeriodEnd: late,
                        hasStripeCustomer: true,
                        hasStripeSubscription: true,
                    }}
                />
                <BillingHistory
                    history={{
                        status: "ok",
                        payments: [],
                        invoices: [
                            {
                                id: "in_1",
                                number: "A-1",
                                createdAt: early,
                                period: { start: early, end: late },
                                amountDue: 1200,
                                amountPaid: 1200,
                                currency: "usd",
                                status: "paid",
                                hostedUrl: null,
                                pdfUrl: null,
                            },
                        ],
                    }}
                />
            </>,
        );
        expect(screen.getByTestId("current-plan")).toHaveTextContent(
            "renews Dec 31, 2026",
        );
        expect(screen.getByTestId("invoice-history")).toHaveTextContent(
            "Dec 1, 2026A-1Dec 1, 2026 – Dec 31, 2026",
        );
    },
);
