import { Prisma } from "@prisma/client";
import type Stripe from "stripe";

import { cancelSubscriptionNow } from "@/features/billing/lib/cancel-workspace-billing";
import {
    hasEnded,
    isCurrentSubscription,
    isMissingResource,
} from "@/features/billing/lib/subscription-guards";
import {
    downgradeWorkspaceToFree,
    markSubscriptionGone,
    subscriptionFingerprint,
    syncSubscriptionIfCurrent,
} from "@/features/billing/lib/sync-subscription";
import { db } from "@/lib/db";
import { isMissingParent } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import { getStripeContext } from "@/lib/stripe";
import { getAppUrl } from "@/lib/url";
import { stripeMetadataSchema } from "@/schemas/billing";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/** Events this endpoint acts on. Everything else is acknowledged and ignored. */
const HANDLED_EVENTS = [
    "checkout.session.completed",
    "customer.subscription.updated",
    "customer.subscription.deleted",
] as const;

type HandledEvent = (typeof HANDLED_EVENTS)[number];

function isHandledEvent(type: string): type is HandledEvent {
    return HANDLED_EVENTS.includes(type as HandledEvent);
}

/**
 * Resolve the workspace an event belongs to. Metadata is the primary route
 * (this app stamps it on every object it creates); the stored subscription id
 * is the fallback for objects created outside the checkout action.
 */
async function resolveWorkspaceId(
    metadata: Stripe.Metadata | null,
    stripeSubscriptionId: string | null,
): Promise<string | null> {
    const parsed = stripeMetadataSchema.safeParse(metadata ?? {});
    if (parsed.success) {
        return parsed.data.workspaceId;
    }

    if (!stripeSubscriptionId) {
        return null;
    }

    const existing = await db.subscription.findUnique({
        where: { stripeSubscriptionId },
        select: { workspaceId: true },
    });

    return existing?.workspaceId ?? null;
}

async function handleCheckoutCompleted(
    stripe: Stripe,
    session: Stripe.Checkout.Session,
): Promise<void> {
    if (session.mode !== "subscription") {
        return;
    }

    const subscriptionId =
        typeof session.subscription === "string"
            ? session.subscription
            : (session.subscription?.id ?? null);

    if (!subscriptionId) {
        console.warn("[stripe-webhook] checkout session without subscription");
        return;
    }

    const workspaceId =
        (await resolveWorkspaceId(session.metadata, subscriptionId)) ??
        session.client_reference_id;

    if (!workspaceId) {
        console.warn(
            "[stripe-webhook] checkout session without a workspace reference",
        );
        return;
    }

    // Read from Stripe rather than from the session snapshot: it carries the
    // authoritative status, price and billing period.
    const { subscription, outcome } = await syncFromStripe(
        stripe,
        workspaceId,
        subscriptionId,
    );
    if (!subscription) {
        console.warn(
            "[stripe-webhook] checkout for a subscription Stripe no longer has",
        );
        return;
    }

    if (outcome === "no-workspace") {
        await endOrphanedCheckout(stripe, session, workspaceId, subscription);
        return;
    }

    // A second checkout can only complete if two were opened before either
    // finished. Keep the subscription the workspace already has and flag the
    // duplicate for a refund rather than silently replacing the live one.
    if (outcome === "replaced") {
        reportError(
            "[stripe-webhook] duplicate subscription from checkout; cancel and refund it in Stripe",
            new Error(`${subscriptionId} for workspace ${workspaceId}`),
        );
    }
}

/**
 * The workspace was deleted while its checkout was being paid, so nobody could
 * cancel the new subscription in the app: end it now.
 *
 * "Not in this database" alone does not prove that. Another deployment, or
 * another product, may share the Stripe account and send its events here. The
 * checkout's return address says whether this app opened it; anything else is
 * only reported, including a checkout opened before `APP_URL` was changed.
 */
async function endOrphanedCheckout(
    stripe: Stripe,
    session: Stripe.Checkout.Session,
    workspaceId: string,
    subscription: Stripe.Subscription,
): Promise<void> {
    const ownAddress = `${await getAppUrl()}/${workspaceId}/`;
    if (!session.success_url?.startsWith(ownAddress)) {
        reportUnknownWorkspace(workspaceId, subscription.id);
        return;
    }

    // Reported first: a retry after an interruption finds it already ended.
    reportError(
        "[stripe-webhook] checkout paid for a deleted workspace; cancelling its subscription, refund the payment in Stripe",
        new Error(`${subscription.id} for workspace ${workspaceId}`),
    );
    await cancelSubscriptionNow(stripe, subscription.id);
}

function reportUnknownWorkspace(workspaceId: string, subscriptionId: string) {
    reportError(
        "[stripe-webhook] live subscription for a workspace that does not exist here; if it was deleted, cancel it in Stripe",
        new Error(`${subscriptionId} for workspace ${workspaceId}`),
    );
}

/** The subscription as Stripe has it now, or `null` if Stripe has no such object. */
async function retrieveSubscription(
    stripe: Stripe,
    subscriptionId: string,
): Promise<Stripe.Subscription | null> {
    try {
        return await stripe.subscriptions.retrieve(subscriptionId);
    } catch (error) {
        if (isMissingResource(error)) return null;
        throw error;
    }
}

/**
 * Whether events about `subscriptionId` may write the workspace's row. When
 * another subscription is stored as live, Stripe is asked about it: if it
 * has ended (its own event still on the way), it is downgraded first so the
 * new one can take its place.
 */
async function settleStoredSubscription(
    stripe: Stripe,
    workspaceId: string,
    subscriptionId: string,
): Promise<boolean> {
    const stored = await db.subscription.findUnique({
        where: { workspaceId },
        select: { status: true, stripeSubscriptionId: true },
    });
    if (isCurrentSubscription(stored, subscriptionId)) return true;

    const storedId = stored?.stripeSubscriptionId;
    if (!storedId) return true;
    const previous = await retrieveSubscription(stripe, storedId);
    if (!previous) {
        await markSubscriptionGone(workspaceId, storedId);
        return true;
    }
    if (!hasEnded(previous.status)) return false;

    await downgradeWorkspaceToFree(workspaceId, previous);
    return true;
}

/** `replaced`: another live one is stored. `no-workspace`: it does not exist. */
type SyncOutcome = "applied" | "replaced" | "no-workspace";

/** Write a subscription, as Stripe has it, onto its workspace. */
async function applySubscription(
    stripe: Stripe,
    workspaceId: string,
    subscription: Stripe.Subscription,
): Promise<SyncOutcome> {
    if (hasEnded(subscription.status)) {
        // Downgrades only if this is the stored subscription.
        await downgradeWorkspaceToFree(workspaceId, subscription);
        return "applied";
    }
    try {
        const applied =
            (await settleStoredSubscription(
                stripe,
                workspaceId,
                subscription.id,
            )) && (await syncSubscriptionIfCurrent(workspaceId, subscription));
        return applied ? "applied" : "replaced";
    } catch (error) {
        if (isMissingParent(error)) return "no-workspace";
        throw error;
    }
}

/** Writes per delivery; a subscription that still changes is left to a retry. */
const MAX_SYNC_WRITES = 3;

/**
 * Write the subscription's current state, then read it again, until what was
 * written is what Stripe says. A delivery can stall between reading and
 * writing while a later one writes a newer state; the last to write notices
 * here that its reading was old. This needs no lock across a call to Stripe.
 */
async function syncFromStripe(
    stripe: Stripe,
    workspaceId: string,
    subscriptionId: string,
): Promise<{ subscription: Stripe.Subscription | null; outcome: SyncOutcome }> {
    let subscription = await retrieveSubscription(stripe, subscriptionId);
    for (let writes = 0; writes < MAX_SYNC_WRITES; writes++) {
        // One Stripe no longer has (deleted test data) has ended, whatever
        // the event's snapshot says.
        if (!subscription) {
            await markSubscriptionGone(workspaceId, subscriptionId);
            return { subscription, outcome: "applied" };
        }
        const outcome = await applySubscription(
            stripe,
            workspaceId,
            subscription,
        );
        // Nothing was written, or an end, which is final.
        if (outcome !== "applied" || hasEnded(subscription.status)) {
            return { subscription, outcome };
        }

        const written = subscriptionFingerprint(subscription);
        subscription = await retrieveSubscription(stripe, subscriptionId);
        if (subscription && subscriptionFingerprint(subscription) === written) {
            return { subscription, outcome };
        }
    }
    throw new Error(`${subscriptionId} kept changing while it was written`);
}

/**
 * `customer.subscription.updated` and `.deleted`. Stripe does not deliver
 * events in order, so the event's snapshot may be older than one already
 * applied: `syncFromStripe` writes the current state instead, which makes the
 * order irrelevant. Events about a subscription the
 * workspace has replaced are ignored.
 */
async function handleSubscriptionChanged(
    stripe: Stripe,
    subscription: Stripe.Subscription,
): Promise<void> {
    const workspaceId = await resolveWorkspaceId(
        subscription.metadata,
        subscription.id,
    );

    if (!workspaceId) {
        console.warn(
            "[stripe-webhook] subscription event without a workspace reference",
        );
        return;
    }

    const { outcome } = await syncFromStripe(
        stripe,
        workspaceId,
        subscription.id,
    );
    if (outcome === "no-workspace") {
        reportUnknownWorkspace(workspaceId, subscription.id);
    } else if (outcome === "replaced") {
        console.warn(
            "[stripe-webhook] ignoring an event for a replaced subscription",
        );
    }
}

/**
 * Stripe webhook receiver.
 *
 * The raw body is read as text because signature verification runs over the
 * exact bytes Stripe signed — parsing to JSON first would invalidate it.
 */
export async function POST(request: Request): Promise<Response> {
    const stripeContext = getStripeContext();
    if (!stripeContext.success) {
        return new Response(stripeContext.error, { status: 503 });
    }
    const { stripe, webhookSecret } = stripeContext.data;

    const signature = request.headers.get("stripe-signature");
    if (!signature) {
        return new Response("Missing stripe-signature header", { status: 400 });
    }

    const payload = await request.text();

    let event: Stripe.Event;
    try {
        event = await stripe.webhooks.constructEventAsync(
            payload,
            signature,
            webhookSecret,
        );
    } catch (error) {
        console.error("[stripe-webhook] signature verification failed", error);
        return new Response("Invalid signature", { status: 400 });
    }

    if (!isHandledEvent(event.type)) {
        return Response.json({ received: true, handled: false });
    }

    // The event is recorded only once it has been applied, so one interrupted
    // half-way is applied by Stripe's next retry. So one event may be applied
    // twice, even at the same time: `syncFromStripe` ends on Stripe's current
    // state either way, and cancelling twice is a no-op.
    try {
        const applied = await db.stripeWebhookEvent.findUnique({
            where: { id: event.id },
            select: { id: true },
        });
        if (applied) {
            return Response.json({ received: true, duplicate: true });
        }
    } catch (error) {
        reportError("[stripe-webhook] could not look up event", error);
        return new Response("Webhook ledger unavailable", { status: 500 });
    }

    try {
        switch (event.type) {
            case "checkout.session.completed":
                await handleCheckoutCompleted(stripe, event.data.object);
                break;
            case "customer.subscription.updated":
                await handleSubscriptionChanged(stripe, event.data.object);
                break;
            case "customer.subscription.deleted":
                await handleSubscriptionChanged(stripe, event.data.object);
                break;
        }
    } catch (error) {
        reportError(`[stripe-webhook] ${event.type} failed`, error);
        return new Response("Webhook handler failed", { status: 500 });
    }

    try {
        await db.stripeWebhookEvent.create({
            data: { id: event.id, type: event.type },
        });
    } catch (error) {
        // P2002: the same event, delivered twice at once, was recorded first.
        const alreadyRecorded =
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002";
        // The work is done either way; a repeat would only do it again.
        if (!alreadyRecorded) {
            reportError("[stripe-webhook] could not record event", error);
        }
    }

    return Response.json({ received: true, handled: true });
}
