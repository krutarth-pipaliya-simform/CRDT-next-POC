/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changeSubscriptionPlanAction } from "@/features/billing/actions/change-subscription-plan";
import { createCheckoutSessionAction } from "@/features/billing/actions/create-checkout-session";
import { createPortalSessionAction } from "@/features/billing/actions/create-portal-session";
import { setCancelAtPeriodEndAction } from "@/features/billing/actions/set-cancel-at-period-end";
import { BillingPanel } from "@/features/billing/components/billing-panel";
import type { WorkspaceSubscription } from "@/features/billing/types";
import { reportCallFailure } from "@/lib/report-error";
import { mockDialogElement } from "@/test/dialog-element";

jest.mock("@/lib/report-error", () => ({ reportCallFailure: jest.fn() }));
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

const lost = () => new TypeError("Failed to fetch");
const outdated = () =>
    Object.assign(new Error("gone"), { name: "UnrecognizedActionError" });
const onLine = jest.spyOn(navigator, "onLine", "get");

beforeAll(mockDialogElement);
beforeEach(() => {
    onLine.mockReturnValue(true);
});

function show(subscription: Partial<WorkspaceSubscription>) {
    render(
        <BillingPanel
            workspaceId="w1"
            stripeConfigured
            enterpriseConfigured
            checkoutOutcome={null}
            subscription={{
                plan: "PRO",
                effectivePlan: "PRO",
                status: "ACTIVE",
                cancelAtPeriodEnd: false,
                currentPeriodEnd: new Date("2027-01-11T00:00:00Z"),
                hasStripeCustomer: true,
                hasStripeSubscription: true,
                ...subscription,
            }}
        />,
    );
}
const FREE = { plan: "FREE", effectivePlan: "FREE" } as const;
const ENTERPRISE = {
    plan: "ENTERPRISE",
    effectivePlan: "ENTERPRISE",
} as const;

interface Case {
    action: jest.Mock;
    subscription: Partial<WorkspaceSubscription>;
    /** Pressed one after the other; the last one runs the action. */
    buttons: string[];
    /** Takes the focus after a failure, if the pressed button goes away. */
    focusAfter?: string;
    name: string;
    /** What certainly did not happen. */
    outcome: string;
    /** What to do when it may have happened. */
    check: RegExp;
}
const SAFE = /safe to try again/;

const CASES: [string, Case][] = [
    [
        "checkout",
        {
            action: jest.mocked(createCheckoutSessionAction),
            subscription: { ...FREE, hasStripeSubscription: false },
            buttons: ["upgrade-button"],
            name: "[billing] checkout",
            outcome: "checkout was not opened",
            check: /Nothing is charged until you pay.*safe to try again/,
        },
    ],
    [
        "the portal",
        {
            action: jest.mocked(createPortalSessionAction),
            subscription: {},
            buttons: ["manage-billing-button"],
            name: "[billing] portal",
            outcome: "Manage billing was not opened",
            check: SAFE,
        },
    ],
    [
        "an upgrade",
        {
            action: jest.mocked(changeSubscriptionPlanAction),
            subscription: {},
            buttons: ["upgrade-button-enterprise", "confirm-switch-plan"],
            focusAfter: "close-switch-plan",
            name: "[billing] change plan",
            outcome: "the plan was not changed",
            check: /may have been charged.*reload.*current plan before/i,
        },
    ],
    [
        "a downgrade",
        {
            action: jest.mocked(changeSubscriptionPlanAction),
            subscription: ENTERPRISE,
            buttons: ["upgrade-button", "confirm-switch-plan"],
            focusAfter: "close-switch-plan",
            name: "[billing] change plan",
            outcome: "the plan was not changed",
            check: /reload.*current plan before/i,
        },
    ],
    [
        "a cancellation",
        {
            action: jest.mocked(setCancelAtPeriodEndAction),
            subscription: {},
            buttons: ["cancel-plan-button", "confirm-cancel-plan"],
            name: "[billing] cancel plan",
            outcome: "the plan was not cancelled",
            check: /reload.*end date.*safe to try again/i,
        },
    ],
    [
        "a resumption",
        {
            action: jest.mocked(setCancelAtPeriodEndAction),
            subscription: { cancelAtPeriodEnd: true },
            buttons: ["resume-plan-button"],
            name: "[billing] resume plan",
            outcome: "the plan is still set to end",
            check: /reload.*renews.*safe to try again/i,
        },
    ],
];

describe.each(CASES)("%s", (_title, test) => {
    const press = async () => {
        for (const id of test.buttons) {
            if (id === "confirm-switch-plan") {
                // Ignores a mouse just after opening, but not the keyboard.
                screen.getByTestId(id).focus();
                await userEvent.keyboard("{Enter}");
            } else {
                await userEvent.click(screen.getByTestId(id));
            }
        }
    };
    const failWith = async (error: Error) => {
        test.action.mockRejectedValueOnce(error);
        show(test.subscription);
        await press();
        expect(reportCallFailure).toHaveBeenCalledWith(
            `${test.name} call failed`,
            error,
        );
        return screen.findByRole("alert");
    };

    it("says it did not happen when offline throughout", async () => {
        onLine.mockReturnValue(false);
        expect(await failWith(lost())).toHaveTextContent(
            `You are offline, so ${test.outcome}. Try again when you are connected.`,
        );
    });

    it("says it did not happen on an outdated page", async () => {
        expect(await failWith(outdated())).toHaveTextContent(
            `The app was updated, so ${test.outcome}. Reload the page`,
        );
    });

    it.each([
        ["the answer is lost", lost()],
        ["the server fails", new Error("An unexpected response")],
    ])("claims nothing when %s", async (_name, error) => {
        const alert = await failWith(error);
        expect(alert).toHaveTextContent(/we cannot tell/);
        expect(alert).toHaveTextContent(test.check);
        expect(alert).not.toHaveTextContent(test.outcome);
    });

    it("keeps the button focused, and is not sent twice", async () => {
        let fail: (error: Error) => void = () => {};
        test.action.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                fail = reject;
            }),
        );
        show(test.subscription);
        await press();
        const button = screen.getByTestId(test.buttons.at(-1) as string);
        expect(button).toHaveFocus();
        await userEvent.dblClick(button);
        await userEvent.keyboard("{Enter} ");
        expect(test.action).toHaveBeenCalledTimes(1);
        fail(lost());
        await screen.findByRole("alert");
        expect(
            test.focusAfter ? screen.getByTestId(test.focusAfter) : button,
        ).toHaveFocus();
    });
});

it("brings the message into view", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView() {
        scrolled.push(this);
    };
    jest.mocked(createPortalSessionAction).mockRejectedValueOnce(lost());
    show({});
    await userEvent.click(screen.getByTestId("manage-billing-button"));
    const alert = await screen.findByRole("alert");
    expect(scrolled.some((element) => element.contains(alert))).toBe(true);
});
