import type { ReactNode } from "react";
import Link from "next/link";

import { cn } from "@/lib/cn";
import type { SubscriptionPlanValue } from "@/schemas/billing";

import { PLANS } from "../lib/plans";

export interface PlanUpsellProps {
    /** What the plan unlocks, e.g. "Longer history" or "This chart". */
    subject: ReactNode;
    plan: SubscriptionPlanValue;
    workspaceId: string;
    /** Only admins can open billing settings; anyone else is told whom to ask. */
    canManageBilling: boolean;
    /** `night` for use inside the dark chart band. */
    surface?: "paper" | "night";
    className?: string;
    "data-testid"?: string;
}

/**
 * "<Subject> is part of <Plan> — upgrade this workspace." The one sentence
 * every locked feature uses. Admins get a link to the workspace's billing
 * settings; members and guests cannot open those, so they get no link.
 */
export function PlanUpsell({
    subject,
    plan,
    workspaceId,
    canManageBilling,
    surface = "paper",
    className,
    "data-testid": testId,
}: PlanUpsellProps) {
    const night = surface === "night";
    return (
        <p
            className={cn(
                "m-0 text-sm",
                night ? "text-paddock-night-subtle" : "text-paddock-subtle",
                className,
            )}
            data-testid={testId}
        >
            {subject} is part of {PLANS[plan].name} —{" "}
            {canManageBilling ? (
                <Link
                    href={`/${workspaceId}/settings/billing`}
                    className={cn(
                        "font-semibold underline underline-offset-2",
                        night ? "text-paddock-night-fg" : "text-paddock-ink",
                    )}
                >
                    upgrade this workspace
                </Link>
            ) : (
                "ask a workspace admin to upgrade"
            )}
            .
        </p>
    );
}
