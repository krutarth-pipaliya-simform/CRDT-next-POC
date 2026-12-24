import { Prisma } from "@prisma/client";
import type Stripe from "stripe";

import {
    hasEnded,
    isCurrentSubscription,
    isMissingResource,
} from "@/features/billing/lib/subscription-guards";
import {
    downgradeWorkspaceToFree,
    markSubscriptionGone,
    syncSubscriptionIfCurrent,
} from "@/features/billing/lib/sync-subscription";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { getStripeContext } from "@/lib/stripe";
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

    // A second checkout can only complete if two were opened before either
    // finished. Keep the subscription the workspace already has and flag the
    // duplicate for a refund rather than silently replacing the live one.
    // Fetch the subscription rather than trusting the session snapshot: it
    // carries the authoritative status, price and billing period.
    const subscription = await retrieveSubscription(stripe, subscriptionId);
    if (!subscription) {
        console.warn(
            "[stripe-webhook] checkout for a subscription Stripe no longer has",
        );
        return;
    }

    const accepted =
        (await settleStoredSubscription(stripe, workspaceId, subscriptionId)) &&
        (await syncSubscriptionIfCurrent(workspaceId, subscription));

    if (!accepted) {
        reportError(
            "[stripe-webhook] duplicate subscription from checkout; cancel and refund it in Stripe",
            new Error(`${subscriptionId} for workspace ${workspaceId}`),
        );
    }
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

/**
 * `customer.subscription.updated` and `.deleted`. Stripe does not deliver
 * events in order, so the event's snapshot may be older than one already
 * applied: the handler re-reads the subscription and writes its current
 * state, which makes the order irrelevant. Events about a subscription the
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

    // A subscription Stripe no longer has (deleted test data) has ended,
    // whatever the event's snapshot says.
    const current = await retrieveSubscription(stripe, subscription.id);
    if (!current) {
        await markSubscriptionGone(workspaceId, subscription.id);
        return;
    }

    if (hasEnded(current.status)) {
        // Downgrades only if this is the stored subscription.
        await downgradeWorkspaceToFree(workspaceId, current);
        return;
    }

    const accepted =
        (await settleStoredSubscription(stripe, workspaceId, current.id)) &&
        (await syncSubscriptionIfCurrent(workspaceId, current));
    if (!accepted) {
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

    // Claim the event before doing any work. Stripe retries deliveries, and the
    // unique primary key turns a replay into a no-op instead of a double write.
    try {
        await db.stripeWebhookEvent.create({
            data: { id: event.id, type: event.type },
        });
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
        ) {
            return Response.json({ received: true, duplicate: true });
        }
        reportError("[stripe-webhook] could not record event", error);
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
        // Release the claim so Stripe's retry can reprocess this event. If that
        // fails too, the retry counts as a duplicate and the event is lost.
        await db.stripeWebhookEvent
            .delete({ where: { id: event.id } })
            .catch((releaseError: unknown) =>
                reportError(
                    "[stripe-webhook] could not release event",
                    releaseError,
                    { extra: { eventId: event.id } },
                ),
            );
        return new Response("Webhook handler failed", { status: 500 });
    }

    return Response.json({ received: true, handled: true });
}
