/**
 * @jest-environment jsdom
 */
import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changeSubscriptionPlanAction } from "@/features/billing/actions/change-subscription-plan";
import { createCheckoutSessionAction } from "@/features/billing/actions/create-checkout-session";
import { setCancelAtPeriodEndAction } from "@/features/billing/actions/set-cancel-at-period-end";
import { BillingPanel } from "@/features/billing/components/billing-panel";
import type { WorkspaceSubscription } from "@/features/billing/types";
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

const change = jest.mocked(changeSubscriptionPlanAction);
const lost = () => new TypeError("Failed to fetch");
const scrolled: Element[] = [];

beforeAll(() => {
    mockDialogElement();
    Element.prototype.scrollIntoView = function scrollIntoView() {
        scrolled.push(this);
    };
});
beforeEach(() => {
    scrolled.length = 0;
    change.mockReset();
});

const PRO = { plan: "PRO", effectivePlan: "PRO" } as const;
const ENTERPRISE = {
    plan: "ENTERPRISE",
    effectivePlan: "ENTERPRISE",
} as const;

function show(subscription: Partial<WorkspaceSubscription>) {
    render(
        <BillingPanel
            workspaceId="w1"
            stripeConfigured
            enterpriseConfigured
            checkoutOutcome={null}
            subscription={{
                ...PRO,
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
const press = (id: string) => userEvent.click(screen.getByTestId(id));
/** With the keyboard: a mouse is ignored just after the dialog opens. */
const confirm = async () => {
    screen.getByTestId("confirm-switch-plan").focus();
    await userEvent.keyboard("{Enter}");
};
const askUpgrade = async (
    subscription: Partial<WorkspaceSubscription> = {},
) => {
    show({ ...PRO, ...subscription });
    await press("upgrade-button-enterprise");
    return screen.getByRole("dialog");
};
const askDowngrade = async (
    subscription: Partial<WorkspaceSubscription> = {},
) => {
    show({ ...ENTERPRISE, ...subscription });
    await press("upgrade-button");
    return screen.getByRole("dialog");
};

describe("the question", () => {
    it("says before an upgrade that the card is charged now", async () => {
        const dialog = await askUpgrade();
        expect(change).not.toHaveBeenCalled();
        expect(dialog).toHaveAccessibleName("Upgrade to Enterprise");
        expect(dialog).toHaveAccessibleDescription(
            /card on file is charged now.*difference between Pro and Enterprise.*rest of this period, until .*2027/,
        );
        expect(dialog).toHaveTextContent(
            /If the payment fails, the plan stays on Pro/,
        );
        expect(dialog).toHaveTextContent(/renews at the Enterprise price/);
        // Stripe leaves pending credit out of an upgrade's invoice.
        expect(dialog).toHaveTextContent(
            /Stripe works out the exact amount.*Credit from an earlier downgrade may only count on a later invoice/,
        );
        // No amount: it would have to come from Stripe.
        expect(dialog).not.toHaveTextContent(/\$/);
        expect(screen.getByTestId("close-switch-plan")).toHaveFocus();
    });

    it("says before a downgrade what is lost and what becomes of the money", async () => {
        const dialog = await askDowngrade();
        expect(change).not.toHaveBeenCalled();
        expect(dialog).toHaveAccessibleName("Switch to Pro");
        expect(dialog).toHaveAccessibleDescription(
            /at once.*loses.*12-month analytics history.*invoice and payment history/,
        );
        expect(dialog).toHaveTextContent(
            /Nothing is charged now.*difference between Enterprise and Pro for the rest of this period becomes a credit on your next invoice.*not paid back/,
        );
    });

    it("does not promise a renewal of a plan that is ending", async () => {
        const dialog = await askUpgrade({ cancelAtPeriodEnd: true });
        expect(dialog).toHaveTextContent(/still ends on .*2027/);
        expect(dialog).not.toHaveTextContent(/renews/);
    });

    it("does not promise a next invoice for a plan that is ending", async () => {
        const dialog = await askDowngrade({ cancelAtPeriodEnd: true });
        expect(dialog).toHaveTextContent(/still ends on .*2027/);
        expect(dialog).toHaveTextContent(
            /difference between Enterprise and Pro for the rest of this period becomes a credit/,
        );
        expect(dialog).not.toHaveTextContent(/next invoice/);
    });

    it("speaks of no charge and no credit during a trial", async () => {
        const dialog = await askUpgrade({ status: "TRIALING" });
        expect(dialog).toHaveTextContent(/trial.*nothing is charged now/);
        expect(dialog).not.toHaveTextContent(/card|payment/);
        change.mockResolvedValueOnce({
            success: true,
            data: { plan: "ENTERPRISE" },
        });
        await confirm();
        expect(change).toHaveBeenCalledWith(
            expect.objectContaining({ status: "TRIALING" }),
        );
        expect(await screen.findByTestId("billing-notice")).toHaveTextContent(
            /^Upgraded to Enterprise\.$/,
        );
    });

    it("does nothing when it is turned down", async () => {
        await askUpgrade();
        await press("close-switch-plan");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByTestId("upgrade-button-enterprise")).toHaveFocus();
        expect(change).not.toHaveBeenCalled();
    });

    it("is not answered by a double click on the button that asks it", async () => {
        await askUpgrade();
        // The browser counts on, although the dialog is under the pointer now.
        fireEvent.click(screen.getByTestId("confirm-switch-plan"), {
            detail: 2,
        });
        expect(change).not.toHaveBeenCalled();
    });

    it("ignores a click just after it opened, and takes one later", async () => {
        const clock = jest.spyOn(performance, "now");
        clock.mockReturnValue(10_000);
        await askUpgrade();
        const button = screen.getByTestId("confirm-switch-plan");
        clock.mockReturnValue(10_400);
        fireEvent.click(button, { detail: 1 });
        expect(change).not.toHaveBeenCalled();

        change.mockResolvedValueOnce({ success: false, error: "Refused" });
        clock.mockReturnValue(10_600);
        fireEvent.click(button, { detail: 1 });
        clock.mockRestore();
        expect(change).toHaveBeenCalledTimes(1);
        await screen.findByText("Refused");
    });

    it("takes a keyboard or screen reader press at once", async () => {
        change.mockResolvedValueOnce({ success: false, error: "Refused" });
        await askUpgrade();
        fireEvent.click(screen.getByTestId("confirm-switch-plan"), {
            detail: 0,
        });
        expect(change).toHaveBeenCalledTimes(1);
        await screen.findByText("Refused");
    });

    it("is not asked before Checkout, where Stripe asks", async () => {
        jest.mocked(createCheckoutSessionAction).mockResolvedValueOnce({
            success: false,
            error: "Refused",
        });
        show({
            plan: "FREE",
            effectivePlan: "FREE",
            hasStripeSubscription: false,
        });
        await press("upgrade-button-enterprise");
        expect(createCheckoutSessionAction).toHaveBeenCalledTimes(1);
        await screen.findByText("Refused");
    });
});

describe("the answer", () => {
    it("is sent once, and the dialog stays until it is there", async () => {
        let answer: (result: {
            success: false;
            error: string;
        }) => void = () => {};
        change.mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        const dialog = await askUpgrade();
        await confirm();
        await userEvent.dblClick(screen.getByTestId("confirm-switch-plan"));
        await userEvent.keyboard("{Enter}");
        expect(screen.getByTestId("confirm-switch-plan")).toHaveFocus();
        expect(change).toHaveBeenCalledTimes(1);
        expect(change).toHaveBeenCalledWith({
            workspaceId: "w1",
            plan: "ENTERPRISE",
            status: "ACTIVE",
        });
        // Closing now would look as if the change had been called off.
        await press("close-switch-plan");
        await userEvent.click(
            screen.getByRole("button", { name: "Close dialog" }),
        );
        expect(dialog).toBeVisible();
        answer({ success: false, error: "Refused" });
        await screen.findByText("Refused");
    });

    it("is shown in view, announced once, with the focus next to it", async () => {
        change.mockResolvedValueOnce({
            success: true,
            data: { plan: "ENTERPRISE" },
        });
        await askUpgrade();
        // Screen readers may miss a region that appears with its text.
        const region = screen.getByTestId("billing-status");
        expect(region).toHaveAttribute("role", "status");
        expect(region).toBeEmptyDOMElement();
        await confirm();

        const notice = await screen.findByTestId("billing-notice");
        expect(notice).toHaveTextContent("Upgraded to Enterprise.");
        expect(region).toContainElement(notice);
        expect(within(region).queryByRole("status")).not.toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(scrolled.some((element) => element.contains(notice))).toBe(true);
        expect(screen.getByTestId("current-plan")).toHaveFocus();
    });

    it.each([
        [false, "The price difference is credited to your next invoice."],
        [true, "The price difference is kept as a credit."],
    ])("does not overstate the credit (ending: %s)", async (ending, text) => {
        change.mockResolvedValueOnce({ success: true, data: { plan: "PRO" } });
        await askDowngrade({ cancelAtPeriodEnd: ending });
        await confirm();
        expect(await screen.findByTestId("billing-notice")).toHaveTextContent(
            `Switched to Pro. ${text}`,
        );
    });

    it("keeps the server's own refusal, in the dialog", async () => {
        change.mockResolvedValueOnce({
            success: false,
            error: "Stripe could not change the plan",
        });
        const dialog = await askUpgrade();
        await confirm();
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
            /^Stripe could not change the plan$/,
        );
        expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("leaves only the message when we cannot tell", async () => {
        change.mockRejectedValueOnce(lost());
        const dialog = await askUpgrade();
        await confirm();
        const alert = await within(dialog).findByRole("alert");
        expect(alert).toHaveTextContent(
            /we cannot tell.*may have been charged/,
        );
        expect(alert).not.toHaveTextContent(/safe to try again/);
        // Neither the old promises nor a way to send it again.
        expect(dialog).not.toHaveTextContent(/is charged now|stays on Pro/);
        expect(
            screen.queryByTestId("confirm-switch-plan"),
        ).not.toBeInTheDocument();
        const close = screen.getByTestId("close-switch-plan");
        expect(close).toHaveTextContent("Close");
        expect(close).toHaveFocus();

        // Still on the page afterwards, but not announced again.
        await userEvent.click(close);
        expect(screen.getByTestId("billing-error")).toHaveTextContent(
            /may have been charged/,
        );
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByTestId("upgrade-button-enterprise")).toHaveFocus();
    });
});

it("does not show an earlier error in a question", async () => {
    change.mockResolvedValueOnce({ success: false, error: "Refused" });
    await askUpgrade();
    await confirm();
    await screen.findByText("Refused");
    await press("close-switch-plan");
    await press("cancel-plan-button");
    expect(screen.queryByText("Refused")).not.toBeInTheDocument();
});

it("keeps the cancel dialog open while cancelling", async () => {
    let answer: (result: { success: false; error: string }) => void = () => {};
    jest.mocked(setCancelAtPeriodEndAction).mockReturnValueOnce(
        new Promise((resolve) => {
            answer = resolve;
        }),
    );
    show({});
    await press("cancel-plan-button");
    await press("confirm-cancel-plan");
    await userEvent.click(screen.getByRole("button", { name: "Keep plan" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    answer({ success: false, error: "Refused" });
    await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("Refused"),
    );
});
