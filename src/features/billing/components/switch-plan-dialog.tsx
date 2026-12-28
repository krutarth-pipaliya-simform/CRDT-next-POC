"use client";

import { useEffect, useRef } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import type { PaidPlanValue, SubscriptionStatusValue } from "@/schemas/billing";

import { PLANS, isUpgrade } from "../lib/plans";

import { BillingNotice } from "./billing-notice";

export interface PlanSwitch {
    from: PaidPlanValue;
    to: PaidPlanValue;
    /** As shown when asked; the server refuses if it is another one by now. */
    status: SubscriptionStatusValue;
}

/** A click this soon belongs to the double click that opened the dialog. */
const DOUBLE_CLICK_MS = 500;

export interface SwitchPlanDialogProps {
    /** The switch asked about; `null` keeps the dialog closed. */
    planSwitch: PlanSwitch | null;
    /** The end of the paid period, as text. */
    periodEnd: string | null;
    /** The plan is set to end then instead of renewing. */
    isEnding: boolean;
    isPending: boolean;
    error: string | null;
    onConfirm: (planSwitch: PlanSwitch) => void;
    onClose: () => void;
}

/**
 * What `changeSubscriptionPlanAction` will do, in words; keep the two in step.
 * It names no amount: only Stripe knows it (tax, credit, discounts).
 */
function describeSwitch(
    { from, to, status }: PlanSwitch,
    {
        periodEnd,
        isEnding,
    }: Pick<SwitchPlanDialogProps, "periodEnd" | "isEnding">,
): { summary: string; details: string } {
    const isTrial = status === "TRIALING";
    const oldName = PLANS[from].name;
    const newName = PLANS[to].name;
    const end = periodEnd ?? "the end of this period";
    const next = isEnding
        ? `The plan still ends on ${end}.`
        : `After ${isTrial ? "the trial" : "that"} it renews at the ${newName} price.`;
    const trial = "The workspace is on a trial, so nothing is charged now.";

    if (isUpgrade(from, to)) {
        return isTrial
            ? { summary: `${newName} starts at once. ${trial}`, details: next }
            : {
                  summary: `The card on file is charged now: the difference between ${oldName} and ${newName} for the rest of this period${periodEnd ? `, until ${periodEnd}` : ""}.`,
                  details: `${next} Stripe works out the exact amount. Credit from an earlier downgrade may only count on a later invoice. If the payment fails, the plan stays on ${oldName}.`,
              };
    }

    const summary = `${newName} starts at once. This workspace loses the 12-month analytics history and the in-app invoice and payment history.`;
    if (isTrial) return { summary, details: `${trial} ${next}` };
    return {
        summary,
        details: isEnding
            ? `Nothing is charged now. The difference between ${oldName} and ${newName} for the rest of this period becomes a credit, which is not paid back. ${next} The credit can only be used if this workspace pays for a plan again.`
            : `Nothing is charged now. The difference between ${oldName} and ${newName} for the rest of this period becomes a credit on your next invoice; it is not paid back. No data is deleted, and invoices stay available in Manage billing.`,
    };
}

/**
 * Asks before a paid workspace moves to another paid plan. After a failure
 * only the message and Close remain: the plan may have changed all the same,
 * so neither the question nor its button would still be right.
 */
export function SwitchPlanDialog({
    planSwitch,
    isPending,
    error,
    onConfirm,
    onClose,
    ...state
}: SwitchPlanDialogProps) {
    const closeRef = useRef<HTMLButtonElement>(null);
    const openedAt = useRef(0);
    const isOpen = planSwitch !== null;

    useEffect(() => {
        if (isOpen) openedAt.current = performance.now();
    }, [isOpen]);

    // The pressed button is gone then.
    useEffect(() => {
        if (isOpen && error) closeRef.current?.focus();
    }, [isOpen, error]);

    const upgrade = planSwitch && isUpgrade(planSwitch.from, planSwitch.to);
    const text =
        planSwitch && !error ? describeSwitch(planSwitch, state) : null;

    return (
        <PaddockDialog
            open={isOpen}
            onClose={onClose}
            titleSerif={upgrade ? "Upgrade to" : "Switch to"}
            titleHeavy={planSwitch ? PLANS[planSwitch.to].name : "another plan"}
            description={text?.summary}
            footer={
                <>
                    <PaddockButton
                        ref={closeRef}
                        variant="ghost"
                        voice="plain"
                        onClick={onClose}
                        pending={isPending && !error}
                        data-autofocus=""
                        data-testid="close-switch-plan"
                    >
                        {planSwitch && !error
                            ? `Stay on ${PLANS[planSwitch.from].name}`
                            : "Close"}
                    </PaddockButton>
                    {planSwitch && !error ? (
                        <PaddockButton
                            voice="plain"
                            onClick={(event) => {
                                // The second half of a double click on the
                                // button that opened this must not pay. The
                                // keyboard and screen readers report 0.
                                const isStray =
                                    event.detail > 1 ||
                                    (event.detail === 1 &&
                                        performance.now() - openedAt.current <
                                            DOUBLE_CLICK_MS);
                                if (!isStray) onConfirm(planSwitch);
                            }}
                            pending={isPending}
                            data-testid="confirm-switch-plan"
                        >
                            {isPending
                                ? "Working..."
                                : !upgrade
                                  ? `Switch to ${PLANS[planSwitch.to].name}`
                                  : planSwitch.status === "TRIALING"
                                    ? "Upgrade now"
                                    : "Upgrade and pay now"}
                        </PaddockButton>
                    ) : null}
                </>
            }
        >
            {error ? (
                <BillingNotice tone="danger">{error}</BillingNotice>
            ) : (
                <p className="m-0 text-paddock-subtle">{text?.details}</p>
            )}
        </PaddockDialog>
    );
}
