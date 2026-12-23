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
) {
    if (!outstanding) {
        return {
            reason: (
                <>
                    {subject} is part of {PLANS[plan].name}
                </>
            ),
            adminAction: "upgrade this workspace",
            request: "upgrade",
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
              adminAction: "pay in billing settings",
              request: "pay it",
          }
        : {
              reason: (
                  <>
                      The first {owed} payment is not finished. {subject}{" "}
                      unlocks once it goes through
                  </>
              ),
              adminAction: "finish it in billing settings",
              request: "finish it",
          };
}

/**
 * "<Subject> is part of <Plan> — upgrade this workspace." The one sentence
 * every locked feature uses. Admins get a link to the workspace's billing
 * settings; members and guests cannot open those, so they get no link. While
 * a payment is outstanding it asks for that payment instead.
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
    const copy = upsellCopy(subject, plan, outstanding);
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
                    {copy.adminAction}
                </Link>
            ) : (
                `ask a workspace admin to ${copy.request}`
            )}
            .
        </p>
    );
}
