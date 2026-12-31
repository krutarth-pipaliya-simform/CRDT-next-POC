"use server";

import { auth } from "@/features/auth/lib/auth";
import {
    checkoutBlockReason,
    isLiveStripeStatus,
    isMissingCustomer,
} from "@/features/billing/lib/subscription-guards";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { isMissingParent } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import { getStripeContext, priceIdForPlan } from "@/lib/stripe";
import { getAppUrl } from "@/lib/url";
import { createCheckoutSessionSchema } from "@/schemas/billing";

export type CreateCheckoutSessionResult =
    | { success: true; data: { url: string } }
    | { success: false; error: string };

/**
 * Start a Stripe Checkout Session that upgrades a Free workspace to a paid
 * plan. A workspace that already pays switches plan in place instead
 * (`changeSubscriptionPlanAction`), so it never ends up with two subscriptions.
 *
 * The workspace id is stamped into both the session metadata and the resulting
 * subscription metadata, which is how the webhook attributes the payment later —
 * the success URL is never trusted for that.
 */
export async function createCheckoutSessionAction(
    input: unknown,
): Promise<CreateCheckoutSessionResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = createCheckoutSessionSchema.safeParse(
        input instanceof FormData ? Object.fromEntries(input.entries()) : input,
    );
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const { workspaceId, plan } = validated.data;

    const role = await getWorkspaceRole(workspaceId);
    if (role !== "ADMIN") {
        return {
            success: false,
            error: "Only workspace admins can manage billing",
        };
    }

    const stripeContext = getStripeContext();
    if (!stripeContext.success) {
        return { success: false, error: stripeContext.error };
    }
    const { stripe } = stripeContext.data;
    const priceId = priceIdForPlan(stripeContext.data, plan);
    if (!priceId) {
        return {
            success: false,
            error: "The Enterprise plan is not configured. Set STRIPE_ENTERPRISE_PRICE_ID.",
        };
    }

    const [workspace, existing] = await Promise.all([
        db.workspace.findUnique({
            where: { id: workspaceId },
            select: { id: true, name: true },
        }),
        db.subscription.findUnique({ where: { workspaceId } }),
    ]);

    if (!workspace) {
        return { success: false, error: "Workspace not found" };
    }

    const blocked = checkoutBlockReason(existing);
    if (blocked) {
        return { success: false, error: blocked };
    }

    /** Opens a checkout for this customer, unless it already pays. */
    const openCheckout = async (
        customer: string,
    ): Promise<CreateCheckoutSessionResult> => {
        // The row lags Stripe until the webhook lands (right after a
        // payment, or while a failed delivery waits for its retry), so
        // ask Stripe too before opening a second subscription.
        const [subscriptions, openCheckouts] = await Promise.all([
            stripe.subscriptions.list({ customer, status: "all", limit: 100 }),
            stripe.checkout.sessions.list({
                customer,
                status: "open",
                limit: 100,
            }),
        ]);
        if (subscriptions.data.some((s) => isLiveStripeStatus(s.status))) {
            return {
                success: false,
                error: "This workspace already has a subscription that is still being set up. Refresh the page in a minute, or open Manage Billing.",
            };
        }
        // Only the newest checkout may be paid: one left open in another
        // tab would start a second subscription. Two clicks at the same
        // moment can still both stay open (each lists before the other
        // exists); if both are paid, the webhook keeps the first and
        // reports the second for a refund.
        await Promise.all(
            openCheckouts.data.map((open) =>
                stripe.checkout.sessions.expire(open.id),
            ),
        );

        // Stripe took a while: do not sell a plan for a deleted workspace.
        const stillThere = await db.workspace.findUnique({
            where: { id: workspaceId },
            select: { id: true },
        });
        if (!stillThere)
            return { success: false, error: "Workspace not found" };

        const baseUrl = await getAppUrl();
        const checkout = await stripe.checkout.sessions.create({
            mode: "subscription",
            customer,
            line_items: [{ price: priceId, quantity: 1 }],
            client_reference_id: workspaceId,
            metadata: { workspaceId },
            subscription_data: { metadata: { workspaceId } },
            success_url: `${baseUrl}/${workspaceId}/settings/billing?checkout=success&plan=${plan}`,
            cancel_url: `${baseUrl}/${workspaceId}/settings/billing?checkout=cancelled`,
        });

        return checkout.url
            ? { success: true, data: { url: checkout.url } }
            : { success: false, error: "Stripe did not return a checkout URL" };
    };

    /** A new Stripe customer, stored in place of `replaced`. */
    const newCustomer = async (replaced: string | null) => {
        const customer = await stripe.customers.create({
            name: workspace.name,
            email: session.user?.email ?? undefined,
            metadata: { workspaceId },
        });
        return storeCustomer(workspaceId, customer.id, replaced);
    };

    // Reuse the workspace's Stripe customer so repeat upgrades keep one
    // billing history instead of spawning a customer per checkout.
    const storedCustomer = existing?.stripeCustomerId ?? null;
    try {
        if (storedCustomer) {
            try {
                return await openCheckout(storedCustomer);
            } catch (error) {
                // Deleted at Stripe, or from before the keys changed. Not with
                // a plan on the row: that may be live in the right account.
                if (!isMissingCustomer(error) || existing?.plan !== "FREE") {
                    throw error;
                }
            }
        }

        const customer = await newCustomer(storedCustomer);
        if (!customer) return { success: false, error: "Workspace not found" };
        return await openCheckout(customer);
    } catch (error) {
        // The workspace was deleted meanwhile: open nothing that can be paid.
        if (isMissingParent(error)) {
            return { success: false, error: "Workspace not found" };
        }
        reportError("[billing] checkout session failed", error);
        return { success: false, error: "Failed to start checkout" };
    }
}

/**
 * Stores a new customer unless another checkout stored one first, and returns
 * the one to use, or `null` if the workspace's row is gone. All of a
 * workspace's checkouts must share a customer: a payment under another would
 * be missed when the workspace is deleted.
 */
async function storeCustomer(
    workspaceId: string,
    stripeCustomerId: string,
    replaced: string | null,
): Promise<string | null> {
    // Not an upsert: with nothing to update, two at once end in an error.
    if (!replaced) {
        await db.subscription.createMany({
            data: [{ workspaceId, stripeCustomerId }],
            skipDuplicates: true,
        });
    }
    await db.subscription.updateMany({
        where: {
            workspaceId,
            stripeCustomerId: replaced,
            // A plan paid for meanwhile keeps the customer that pays for it.
            ...(replaced ? { plan: "FREE" } : {}),
        },
        data: { stripeCustomerId },
    });
    const row = await db.subscription.findUnique({
        where: { workspaceId },
        select: { stripeCustomerId: true },
    });
    return row?.stripeCustomerId ?? null;
}
