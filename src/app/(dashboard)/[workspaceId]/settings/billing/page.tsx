import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DisplayHeading } from "@/components/paddock/display-heading";
import { BillingHistory } from "@/features/billing/components/billing-history";
import { BillingPanel } from "@/features/billing/components/billing-panel";
import { getBillingHistory } from "@/features/billing/queries/get-billing-history";
import { getWorkspaceSubscription } from "@/features/billing/queries/get-workspace-subscription";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { isEnterpriseConfigured, isStripeConfigured } from "@/lib/stripe";
import { billingSearchParamsSchema } from "@/schemas/billing";

export const metadata: Metadata = { title: "Billing" };

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface BillingSettingsPageProps {
    params: Promise<{ workspaceId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function BillingSettingsPage({
    params,
    searchParams,
}: BillingSettingsPageProps) {
    const [{ workspaceId }, rawSearchParams] = await Promise.all([
        params,
        searchParams,
    ]);
    const { checkout, plan: checkoutPlan } =
        billingSearchParamsSchema.parse(rawSearchParams);

    // The settings layout checks this too, but a layout does not re-run on
    // navigation, and the subscription says whether a payment failed.
    await verifyWorkspaceRole(workspaceId, ["ADMIN"]);

    const [subscription, workspace, history] = await Promise.all([
        getWorkspaceSubscription(workspaceId),
        getWorkspace(workspaceId),
        getBillingHistory(workspaceId),
    ]);
    if (!subscription || !workspace) {
        notFound();
    }

    return (
        <div className="flex flex-col gap-7 pt-2">
            <div className="flex flex-col gap-2">
                <DisplayHeading
                    as="h2"
                    size="md"
                    layout="inline"
                    serif="Plan and"
                    heavy="billing"
                />
                <p className="m-0 text-paddock-subtle">
                    Subscriptions are billed per workspace and managed by
                    Stripe.
                </p>
            </div>

            <BillingPanel
                workspaceId={workspaceId}
                workspaceName={workspace.name}
                subscription={subscription}
                stripeConfigured={isStripeConfigured()}
                enterpriseConfigured={isEnterpriseConfigured()}
                checkoutOutcome={checkout ?? null}
                checkoutPlan={checkoutPlan ?? null}
            />

            <BillingHistory history={history} />
        </div>
    );
}
