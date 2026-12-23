import type { ReactNode } from "react";
import Link from "next/link";

import { cn } from "@/lib/cn";
import type { SubscriptionPlanValue } from "@/schemas/billing";

import type { OutstandingPayment } from "../lib/outstanding-payment";
import { PLANS } from "../lib/plans";

export interface PlanUpsellProps {
    /** What the plan unlocks, e.g. "Longer history" or "This chart". */
    subject: ReactNode;
    plan: SubscriptionPlanValue;
    workspaceId: string;
    /** Only admins can open billing settings; anyone else is told whom to ask. */
    canManageBilling: boolean;
    /** An unpaid plan locks the feature too, and must be paid, not upgraded. */
    outstanding?: OutstandingPayment | null;
    /** `night` for use inside the dark chart band. */
    surface?: "paper" | "night";
    className?: string;
    "data-testid"?: string;
}

function upsellCopy(
    subject: ReactNode,
    plan: SubscriptionPlanValue,
    outstanding: OutstandingPayment | null,
    canManageBilling: boolean,
) {
    if (!outstanding) {
        return {
            reason: (
                <>
                    {subject} is part of {PLANS[plan].name}
                </>
            ),
            action: canManageBilling
                ? "upgrade this workspace"
                : "ask a workspace admin to upgrade",
        };
    }

    // Billing is admin-only, so nobody else learns that a payment is owed.
    if (!canManageBilling) {
        return {
            reason: <>{subject} is locked right now</>,
            action: "ask a workspace admin to check billing",
        };
    }

    const owed = PLANS[outstanding.plan].name;
    return outstanding.kind === "renewal"
        ? {
              reason: (
                  <>
                      The last {owed} payment failed. {subject} is locked until
                      it is paid
                  </>
              ),
              action: "pay in billing settings",
          }
        : {
              reason: (
                  <>
                      The first {owed} payment is not finished. {subject}{" "}
                      unlocks once it goes through
                  </>
              ),
              action: "finish it in billing settings",
          };
}

/**
 * "<Subject> is part of <Plan> — upgrade this workspace." The one sentence
 * every locked feature uses. Admins get a link to the workspace's billing
 * settings; members and guests cannot open those, so they get no link. While
 * a payment is outstanding it asks admins for that payment instead, and tells
 * anyone else only that the feature is locked.
 */
export function PlanUpsell({
    subject,
    plan,
    workspaceId,
    canManageBilling,
    outstanding = null,
    surface = "paper",
    className,
    "data-testid": testId,
}: PlanUpsellProps) {
    const night = surface === "night";
    const copy = upsellCopy(subject, plan, outstanding, canManageBilling);
    return (
        <p
            className={cn(
                "m-0 text-sm",
                night ? "text-paddock-night-subtle" : "text-paddock-subtle",
                className,
            )}
            data-testid={testId}
        >
            {copy.reason} —{" "}
            {canManageBilling ? (
                <Link
                    href={`/${workspaceId}/settings/billing`}
                    className={cn(
                        "font-semibold underline underline-offset-2",
                        night ? "text-paddock-night-fg" : "text-paddock-ink",
                    )}
                >
                    {copy.action}
                </Link>
            ) : (
                copy.action
            )}
            .
        </p>
    );
}
