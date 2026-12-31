"use client";

import { useRef, useState, useTransition } from "react";

import { ContourBackground } from "@/components/paddock/contour-background";
import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import { PlanCard } from "@/components/paddock/plan-card";
import { Tag } from "@/components/paddock/tag";
import {
    SAFE_TO_RETRY,
    settleAction,
    type SettleActionOptions,
} from "@/features/pwa/lib/action-failure";
import { cn } from "@/lib/cn";
import type {
    PaidPlanValue,
    SubscriptionPlanValue,
    SubscriptionStatusValue,
} from "@/schemas/billing";

import { changeSubscriptionPlanAction } from "../actions/change-subscription-plan";
import { createCheckoutSessionAction } from "../actions/create-checkout-session";
import { createPortalSessionAction } from "../actions/create-portal-session";
import { setCancelAtPeriodEndAction } from "../actions/set-cancel-at-period-end";
import { formatBillingDate } from "../lib/format-billing-date";
import { outstandingPayment } from "../lib/outstanding-payment";
import { PLANS, PLAN_ORDER, isUpgrade } from "../lib/plans";
import type { WorkspaceSubscription } from "../types";

import { BillingNotice } from "./billing-notice";
import { SwitchPlanDialog, type PlanSwitch } from "./switch-plan-dialog";

export interface BillingPanelProps {
    workspaceId: string;
    subscription: WorkspaceSubscription;
    /** False when Stripe env vars are absent — the page says so instead of failing on click. */
    stripeConfigured: boolean;
    /** False until STRIPE_ENTERPRISE_PRICE_ID is set; Enterprise is then listed but not for sale. */
    enterpriseConfigured?: boolean;
    /** `?checkout=` value Stripe appended when returning from the hosted page. */
    checkoutOutcome: "success" | "cancelled" | null;
    /** `?plan=` the checkout was for, so the notice about it names it. */
    checkoutPlan?: PaidPlanValue | null;
    /** Names the workspace in the current-plan band. */
    workspaceName?: string;
}

const STATUS_COPY: Record<SubscriptionStatusValue, string> = {
    ACTIVE: "Active",
    TRIALING: "Trialing",
    PAST_DUE: "Payment past due",
    CANCELED: "Cancelled",
    INCOMPLETE: "Awaiting payment confirmation",
};

/** States where the subscription is in good standing get the lime dot. */
const IN_GOOD_STANDING: Record<SubscriptionStatusValue, boolean> = {
    ACTIVE: true,
    TRIALING: true,
    PAST_DUE: false,
    CANCELED: false,
    INCOMPLETE: false,
};

type ActionResult<T> =
    { success: true; data: T } | { success: false; error: string };

function isPaidPlan(plan: SubscriptionPlanValue): plan is PaidPlanValue {
    return plan !== "FREE";
}

/**
 * The plan cards are a screen below the messages, which may say that a plan
 * was charged for: unseen, that invites a second press. (jsdom cannot scroll.)
 */
function bringIntoView(element: HTMLElement | null) {
    element?.scrollIntoView?.({ block: "center" });
}

/**
 * What to say after Stripe's page sent the admin back, or `null` when that is
 * out of date: the address keeps `?checkout=success` on every later visit.
 */
function describeCheckout(
    { effectivePlan, status }: WorkspaceSubscription,
    boughtPlan: PaidPlanValue | null,
): string | null {
    if (isPaidPlan(effectivePlan)) {
        // No checkout opens for a paid workspace, so another plan came later
        // (or, very rarely, two admins paid at the same moment).
        return !boughtPlan || boughtPlan === effectivePlan
            ? `Checkout is complete. The ${PLANS[effectivePlan].name} plan is active.`
            : null;
    }
    // A renewal failed or the first payment is unfinished: the plan band says
    // what to do, and "complete" here would tell the admin to wait instead.
    if (status === "PAST_DUE" || status === "INCOMPLETE") return null;

    const rest = `${boughtPlan ? PLANS[boughtPlan].name : "new"} plan activates as soon as Stripe confirms the subscription. Reload the page if this message stays.`;
    // An ended plan looks the same before a new purchase is confirmed and
    // after the bought one has ended.
    return status === "CANCELED"
        ? `If you have just paid, the ${rest}`
        : `Checkout is complete. The ${rest}`;
}

export function BillingPanel({
    workspaceId,
    subscription,
    stripeConfigured,
    enterpriseConfigured = false,
    checkoutOutcome,
    checkoutPlan = null,
    workspaceName,
}: BillingPanelProps) {
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [confirmingCancel, setConfirmingCancel] = useState(false);
    const [planSwitch, setPlanSwitch] = useState<PlanSwitch | null>(null);
    // The error was read in a dialog, so the page only keeps it.
    const [errorSeen, setErrorSeen] = useState(false);
    const currentPlanRef = useRef<HTMLElement>(null);
    const focusPlanOnClose = useRef(false);
    const dialogOpen = confirmingCancel || planSwitch !== null;

    const currentPlan = subscription.effectivePlan;
    const paid = isPaidPlan(currentPlan);
    const outstanding = outstandingPayment(subscription);
    // A workspace whose renewal failed is still on the plan it owes for, even
    // though it only has Free features until it pays. One whose first payment
    // never completed has not started that plan yet.
    const shownPlan =
        outstanding?.kind === "renewal" ? outstanding.plan : currentPlan;
    const checkoutMessage =
        checkoutOutcome === "success"
            ? describeCheckout(subscription, checkoutPlan)
            : null;
    const renewsOn = formatBillingDate(subscription.currentPeriodEnd);
    const longerRanges = PLANS.PRO.analyticsRanges
        .filter((range) => !PLANS.FREE.analyticsRanges.includes(range))
        .map((range) => range.replace("d", ""))
        .join(" and ");
    // A paid plan backed by a live Stripe subscription can be switched or
    // cancelled in place; anything else goes through Checkout.
    const managesInPlace = paid && subscription.hasStripeSubscription;

    const clearMessages = () => {
        setError(null);
        setErrorSeen(false);
        setNotice(null);
    };

    const closeDialog = () => {
        // The dialog has just given the focus back to its trigger, which goes
        // away with the change.
        if (focusPlanOnClose.current) {
            focusPlanOnClose.current = false;
            currentPlanRef.current?.focus({ preventScroll: true });
        }
        // Closing while it runs would look as if it had been called off.
        if ((isPending && !error) || !dialogOpen) return;
        setConfirmingCancel(false);
        setPlanSwitch(null);
        setErrorSeen(true);
    };

    /** Reports a finished change, next to the plan it changed. */
    const finish = (message: string) => {
        if (dialogOpen) focusPlanOnClose.current = true;
        else currentPlanRef.current?.focus({ preventScroll: true });
        setConfirmingCancel(false);
        setPlanSwitch(null);
        setNotice(message);
    };

    const run = <T,>(
        action: () => Promise<ActionResult<T>>,
        failure: SettleActionOptions<object>,
        onSuccess: (data: T) => void,
    ) => {
        clearMessages();
        startTransition(async () => {
            const result = await settleAction(action(), failure);
            if (!result.success) {
                setError(result.error);
                return;
            }
            onSuccess(result.data);
        });
    };

    // Checkout and the portal hand back a Stripe-hosted URL; the browser
    // leaves the app for it.
    const leaveFor = ({ url }: { url: string }) => {
        window.location.assign(url);
    };

    const handleCheckout = (plan: PaidPlanValue) =>
        run(
            () => createCheckoutSessionAction({ workspaceId, plan }),
            {
                name: "[billing] checkout",
                outcome: "checkout was not opened",
                check: `Nothing is charged until you pay on Stripe's page. ${SAFE_TO_RETRY}`,
            },
            leaveFor,
        );

    const handleManage = () =>
        run(
            () => createPortalSessionAction({ workspaceId }),
            {
                name: "[billing] portal",
                outcome: "Manage billing was not opened",
                check: `Opening it changes nothing by itself. ${SAFE_TO_RETRY}`,
            },
            leaveFor,
        );

    const handleSwitch = ({ from, to: plan, status }: PlanSwitch) =>
        run(
            () => changeSubscriptionPlanAction({ workspaceId, plan, status }),
            {
                name: "[billing] change plan",
                outcome: "the plan was not changed",
                // Not safe to repeat blindly: the first request may still be
                // running, and an upgrade is charged at once.
                check: `${
                    isUpgrade(from, plan)
                        ? "The plan may have changed, and you may have been charged for it."
                        : "The plan may have changed."
                } Wait a minute, then reload the page and look at the current plan before you try again.`,
            },
            () =>
                finish(
                    [
                        isUpgrade(from, plan)
                            ? `Upgraded to ${PLANS[plan].name}.`
                            : `Switched to ${PLANS[plan].name}.`,
                        // A trial has nothing to charge or to credit.
                        ...(status === "TRIALING"
                            ? []
                            : isUpgrade(from, plan)
                              ? ["The prorated difference is invoiced now."]
                              : subscription.cancelAtPeriodEnd
                                ? ["The price difference is kept as a credit."]
                                : [
                                      "The price difference is credited to your next invoice.",
                                  ]),
                    ].join(" "),
                ),
        );

    const handleCancellation = (cancel: boolean) =>
        run(
            () => setCancelAtPeriodEndAction({ workspaceId, cancel }),
            // Both only set or clear the end date, so a repeat changes nothing.
            cancel
                ? {
                      name: "[billing] cancel plan",
                      outcome: "the plan was not cancelled",
                      check: `Reload the page to see whether the plan has an end date. ${SAFE_TO_RETRY}`,
                  }
                : {
                      name: "[billing] resume plan",
                      outcome: "the plan is still set to end",
                      check: `Reload the page to see whether the plan renews. ${SAFE_TO_RETRY}`,
                  },
            () =>
                finish(
                    cancel
                        ? `${PLANS[currentPlan].name} stays active until ${renewsOn ?? "the end of the period"}, then this workspace moves to Free.`
                        : `${PLANS[currentPlan].name} will renew as usual.`,
                ),
        );

    const manageLabel = !outstanding
        ? "Manage billing"
        : outstanding.kind === "renewal"
          ? "Pay in Manage billing"
          : "Finish in Manage billing";

    /** The action under a plan card: buy it, switch to it, or nothing. */
    const planAction = (planId: SubscriptionPlanValue) => {
        // The server refuses every checkout until the outstanding payment is
        // settled, so none is offered.
        if (outstanding || planId === currentPlan || !isPaidPlan(planId)) {
            return undefined;
        }

        const unavailable = planId === "ENTERPRISE" && !enterpriseConfigured;
        const name = PLANS[planId].name;
        const label = managesInPlace
            ? isUpgrade(currentPlan, planId)
                ? `Upgrade to ${name}`
                : `Switch to ${name}`
            : `Upgrade to ${name}`;

        return (
            <PaddockButton
                surface={planId === "PRO" ? "night" : "paper"}
                variant={planId === "PRO" ? "primary" : "outline"}
                onClick={() => {
                    if (!managesInPlace) return handleCheckout(planId);
                    clearMessages();
                    setPlanSwitch({
                        from: currentPlan,
                        to: planId,
                        status: subscription.status,
                    });
                }}
                disabled={!stripeConfigured || unavailable}
                pending={isPending}
                title={
                    unavailable
                        ? "Set STRIPE_ENTERPRISE_PRICE_ID to sell this plan"
                        : undefined
                }
                data-testid={
                    planId === "PRO"
                        ? "upgrade-button"
                        : `upgrade-button-${planId.toLowerCase()}`
                }
            >
                {isPending ? "Working..." : label}
            </PaddockButton>
        );
    };

    return (
        <div className="flex flex-col gap-7" data-testid="billing-panel">
            {checkoutMessage ? (
                <BillingNotice tone="success" data-testid="checkout-success">
                    {checkoutMessage}
                </BillingNotice>
            ) : null}
            {checkoutOutcome === "cancelled" ? (
                <BillingNotice tone="warning" data-testid="checkout-cancelled">
                    Checkout was cancelled. This workspace is unchanged.
                </BillingNotice>
            ) : null}
            {!stripeConfigured ? (
                <BillingNotice tone="warning" data-testid="stripe-unconfigured">
                    Stripe is not configured. Set STRIPE_SECRET_KEY,
                    STRIPE_WEBHOOK_SECRET and STRIPE_PRO_PRICE_ID to enable
                    checkout.
                </BillingNotice>
            ) : null}
            {/* While a dialog is open it shows the error itself. */}
            {error && !dialogOpen ? (
                <div ref={errorSeen ? undefined : bringIntoView}>
                    <BillingNotice
                        tone="danger"
                        announce={!errorSeen}
                        data-testid="billing-error"
                    >
                        {error}
                    </BillingNotice>
                </div>
            ) : null}
            <div>
                {/* Always there: a region added with its text may go unread. */}
                <div role="status" data-testid="billing-status">
                    {notice ? (
                        <div ref={bringIntoView} className="pb-7">
                            <BillingNotice
                                tone="success"
                                announce={false}
                                data-testid="billing-notice"
                            >
                                {notice}
                            </BillingNotice>
                        </div>
                    ) : null}
                </div>

                <section
                    ref={currentPlanRef}
                    tabIndex={-1}
                    aria-label="Current plan"
                    data-testid="current-plan"
                    data-plan={shownPlan}
                    className="paddock-night relative overflow-hidden rounded-paddock-panel px-6 py-8 sm:px-8 sm:py-8.5"
                >
                    <ContourBackground pattern="panel" surface="night" />
                    <div className="relative flex flex-wrap items-end justify-between gap-6">
                        <div className="flex min-w-0 flex-col gap-2.5">
                            <Tag tone="night-subtle">Current plan</Tag>
                            <p className="m-0 leading-[0.84]">
                                <span className="paddock-serif block text-[clamp(2rem,5vw,2.75rem)] text-paddock-lime">
                                    {workspaceName ?? "This workspace"} is on
                                </span>{" "}
                                <span className="paddock-heavy block text-[clamp(2rem,10vw,6rem)]">
                                    {PLANS[shownPlan].name}
                                </span>
                            </p>
                            <p className="paddock-mono m-0 flex items-center gap-2 text-[0.8125rem] text-paddock-night-subtle">
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        "size-2 shrink-0 rounded-full",
                                        IN_GOOD_STANDING[subscription.status]
                                            ? "bg-paddock-lime"
                                            : "border-[1.5px] border-paddock-night-subtle",
                                    )}
                                />
                                {outstanding?.kind === "first"
                                    ? `${PLANS[outstanding.plan].name} · `
                                    : null}
                                {STATUS_COPY[subscription.status]}
                                {renewsOn &&
                                    paid &&
                                    (subscription.cancelAtPeriodEnd
                                        ? ` · ends ${renewsOn}`
                                        : ` · renews ${renewsOn}`)}
                            </p>
                        </div>

                        <div className="flex max-w-[22.5rem] flex-col items-start gap-3 sm:items-end">
                            {outstanding ? (
                                <p
                                    className="m-0 text-paddock-night-subtle sm:text-right"
                                    data-testid="outstanding-payment"
                                >
                                    {outstanding.kind === "renewal"
                                        ? `The last ${PLANS[outstanding.plan].name} payment failed. This workspace has Free features until it is paid.`
                                        : `The first ${PLANS[outstanding.plan].name} payment is not finished. ${PLANS[outstanding.plan].name} starts once it goes through.`}
                                </p>
                            ) : currentPlan === "FREE" ? (
                                <>
                                    <p className="m-0 text-paddock-night-subtle sm:text-right">
                                        Longer analytics history is part of Pro.
                                        Upgrade this workspace to see{" "}
                                        {longerRanges} days.
                                    </p>
                                    <PaddockButton
                                        surface="night"
                                        onClick={() => handleCheckout("PRO")}
                                        disabled={!stripeConfigured}
                                        pending={isPending}
                                    >
                                        {isPending
                                            ? "Redirecting..."
                                            : "Upgrade to Pro"}
                                    </PaddockButton>
                                </>
                            ) : null}
                            {subscription.hasStripeCustomer ? (
                                <PaddockButton
                                    variant={
                                        outstanding ? "primary" : "outline"
                                    }
                                    voice={outstanding ? undefined : "plain"}
                                    surface="night"
                                    onClick={handleManage}
                                    disabled={!stripeConfigured}
                                    pending={isPending}
                                    data-testid="manage-billing-button"
                                >
                                    {isPending ? "Opening..." : manageLabel}
                                </PaddockButton>
                            ) : null}
                            {managesInPlace ? (
                                subscription.cancelAtPeriodEnd ? (
                                    <PaddockButton
                                        variant="outline"
                                        voice="plain"
                                        surface="night"
                                        onClick={() =>
                                            handleCancellation(false)
                                        }
                                        disabled={!stripeConfigured}
                                        pending={isPending}
                                        data-testid="resume-plan-button"
                                    >
                                        Keep {PLANS[currentPlan].name}
                                    </PaddockButton>
                                ) : (
                                    <PaddockButton
                                        variant="ghost"
                                        voice="plain"
                                        surface="night"
                                        onClick={() => {
                                            clearMessages();
                                            setConfirmingCancel(true);
                                        }}
                                        disabled={!stripeConfigured}
                                        pending={isPending}
                                        data-testid="cancel-plan-button"
                                    >
                                        Cancel plan
                                    </PaddockButton>
                                )
                            ) : null}
                        </div>
                    </div>
                </section>
            </div>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(20rem,100%),1fr))] gap-4">
                {PLAN_ORDER.map((planId) => {
                    const plan = PLANS[planId];
                    const isCurrent = planId === shownPlan;

                    return (
                        <div
                            key={planId}
                            data-testid={`plan-card-${planId.toLowerCase()}`}
                            className="min-w-0"
                        >
                            <PlanCard
                                name={plan.name}
                                tagline={plan.tagline}
                                price={plan.price}
                                cadence={plan.cadence}
                                features={plan.features}
                                current={isCurrent}
                                featured={planId === "PRO"}
                                className="h-full"
                                action={planAction(planId)}
                            />
                        </div>
                    );
                })}
            </div>

            <PaddockDialog
                open={confirmingCancel}
                onClose={closeDialog}
                titleSerif="Cancel"
                titleHeavy={PLANS[currentPlan].name}
                description={`The plan stays active until ${renewsOn ?? "the end of the current period"}. After that this workspace moves to Free and keeps all of its data.`}
                footer={
                    <>
                        <PaddockButton
                            variant="ghost"
                            voice="plain"
                            onClick={closeDialog}
                            pending={isPending && !error}
                        >
                            Keep plan
                        </PaddockButton>
                        <PaddockButton
                            variant="danger"
                            voice="plain"
                            onClick={() => handleCancellation(true)}
                            pending={isPending}
                            data-testid="confirm-cancel-plan"
                        >
                            {isPending
                                ? "Cancelling..."
                                : "Cancel at period end"}
                        </PaddockButton>
                    </>
                }
            >
                {error ? (
                    <BillingNotice tone="danger">{error}</BillingNotice>
                ) : (
                    <p className="m-0 text-paddock-subtle">
                        Longer analytics history locks again when the plan ends.
                        You can take the cancellation back until then.
                    </p>
                )}
            </PaddockDialog>

            <SwitchPlanDialog
                planSwitch={planSwitch}
                periodEnd={renewsOn}
                isEnding={subscription.cancelAtPeriodEnd}
                isPending={isPending}
                error={error}
                onConfirm={handleSwitch}
                onClose={closeDialog}
            />
        </div>
    );
}
