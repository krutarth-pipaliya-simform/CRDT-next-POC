import Stripe from "stripe";

import { env } from "@/lib/env";
import { reportError } from "@/lib/report-error";
import { db, resetDb } from "@/test/mock-db";
import { prismaError } from "@/test/prisma-error";

import { POST } from "./route";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/env", () => ({ env: {} }));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

// The real SDK, so signatures are really checked; only its one network call
// is replaced, by the subscriptions in `atStripe`.
const SECRET = "whsec_test";
const stripe = new Stripe("sk_test_unit");
const retrieve = jest.spyOn(stripe.subscriptions, "retrieve");

interface StripeSide {
    status: string;
    price?: string;
    workspaceId?: string;
    cancelAt?: number;
}
let atStripe: Record<string, StripeSide>;

interface Row {
    workspaceId: string;
    plan: string;
    status: string;
    stripeSubscriptionId: string | null;
    [column: string]: unknown;
}
let row: Row | null;
let ledger: Set<string>;

function subscriptionObject(id: string) {
    const { status, price = "price_pro", workspaceId, cancelAt } = atStripe[id];
    return {
        id,
        object: "subscription",
        status,
        customer: "cus_1",
        metadata: workspaceId ? { workspaceId } : {},
        cancel_at_period_end: false,
        cancel_at: cancelAt ?? null,
        items: {
            data: [{ price: { id: price }, current_period_end: 1_800_000_000 }],
        },
    };
}

/** Just enough of the table to run the handler's conditional writes. */
function matches(where: Record<string, unknown>): boolean {
    if (!row) return false;
    const current = row;
    return Object.entries(where).every(([key, value]) =>
        key === "OR"
            ? (value as Record<string, unknown>[]).some(matches)
            : current[key] === value,
    );
}

beforeEach(() => {
    resetDb();
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    globalThis.stripeClient = stripe;
    Object.assign(env, {
        STRIPE_SECRET_KEY: "sk_test_unit",
        STRIPE_WEBHOOK_SECRET: SECRET,
        STRIPE_PRO_PRICE_ID: "price_pro",
        STRIPE_ENTERPRISE_PRICE_ID: "price_ent",
    });

    atStripe = {};
    row = null;
    ledger = new Set();

    retrieve.mockImplementation(((id: string) =>
        atStripe[id]
            ? Promise.resolve(subscriptionObject(id))
            : Promise.reject(
                  Object.assign(new Error("No such subscription"), {
                      code: "resource_missing",
                  }),
              )) as unknown as typeof stripe.subscriptions.retrieve);

    db.stripeWebhookEvent.create.mockImplementation(async ({ data }) => {
        if (ledger.has(data.id)) throw prismaError("P2002");
        ledger.add(data.id);
    });
    db.stripeWebhookEvent.findUnique.mockImplementation(async ({ where }) =>
        ledger.has(where.id) ? { id: where.id } : null,
    );
    db.subscription.findUnique.mockImplementation(async ({ where }) =>
        matches(where) ? row : null,
    );
    db.subscription.updateMany.mockImplementation(async ({ where, data }) => {
        if (!matches(where)) return { count: 0 };
        row = { ...row, ...data };
        return { count: 1 };
    });
    db.subscription.create.mockImplementation(async ({ data }) => {
        if (row) throw prismaError("P2002");
        row = data;
    });
});

afterEach(() => {
    globalThis.stripeClient = undefined;
});

let eventCount = 0;

/** Delivers an event as Stripe would, signed unless told otherwise. */
async function deliver(
    type: string,
    object: object,
    {
        id = `evt_${++eventCount}`,
        signature,
    }: { id?: string; signature?: string | null } = {},
) {
    const payload = JSON.stringify({ id, type, data: { object } });
    const signed =
        signature === undefined
            ? stripe.webhooks.generateTestHeaderString({
                  payload,
                  secret: SECRET,
              })
            : signature;
    const response = await POST(
        new Request("http://app.test/api/webhooks/stripe", {
            method: "POST",
            body: payload,
            headers: signed ? { "stripe-signature": signed } : {},
        }),
    );
    return { status: response.status, body: await response.text() };
}

const HANDLED = {
    status: 200,
    body: JSON.stringify({ received: true, handled: true }),
};

const checkout = (overrides: object = {}) => ({
    object: "checkout.session",
    mode: "subscription",
    subscription: "sub_1",
    metadata: { workspaceId: "w1" },
    client_reference_id: "w1",
    ...overrides,
});

function stored(id: string | null, status = "ACTIVE", plan = "PRO") {
    row = { workspaceId: "w1", plan, status, stripeSubscriptionId: id };
}

describe("who may call it", () => {
    afterEach(() => {
        expect(db.stripeWebhookEvent.create).not.toHaveBeenCalled();
        expect(row).toBeNull();
    });

    it("answers 503 until Stripe is configured", async () => {
        env.STRIPE_WEBHOOK_SECRET = undefined;
        const response = await deliver("checkout.session.completed", {});
        expect(response.status).toBe(503);
    });

    it("refuses an unsigned request", async () => {
        atStripe.sub_1 = { status: "active" };
        expect(
            await deliver("checkout.session.completed", checkout(), {
                signature: null,
            }),
        ).toEqual({ status: 400, body: "Missing stripe-signature header" });
    });

    it.each([
        ["another secret", "whsec_wrong", undefined],
        ["another payload", SECRET, '{"id":"evt_other"}'],
    ])("refuses a signature made for %s", async (_name, secret, signed) => {
        atStripe.sub_1 = { status: "active" };
        const payload = signed ?? JSON.stringify(checkout());
        expect(
            await deliver("checkout.session.completed", checkout(), {
                signature: stripe.webhooks.generateTestHeaderString({
                    payload,
                    secret,
                }),
            }),
        ).toEqual({ status: 400, body: "Invalid signature" });
    });

    it("refuses an old request sent again", async () => {
        const payload = JSON.stringify({
            id: "evt_old",
            type: "checkout.session.completed",
            data: { object: checkout() },
        });
        expect(
            await deliver("checkout.session.completed", checkout(), {
                id: "evt_old",
                signature: stripe.webhooks.generateTestHeaderString({
                    payload,
                    secret: SECRET,
                    timestamp: Math.floor(Date.now() / 1000) - 3600,
                }),
            }),
        ).toMatchObject({ status: 400 });
    });
});

it("acknowledges an event type it does not use, and records nothing", async () => {
    expect(await deliver("invoice.paid", {})).toEqual({
        status: 200,
        body: JSON.stringify({ received: true, handled: false }),
    });
    expect(ledger.size).toBe(0);
});

describe("checkout.session.completed", () => {
    it("gives the workspace the plan Stripe says is paid for", async () => {
        atStripe.sub_1 = { status: "active", price: "price_ent" };
        expect(await deliver("checkout.session.completed", checkout())).toEqual(
            HANDLED,
        );
        expect(row).toEqual({
            workspaceId: "w1",
            plan: "ENTERPRISE",
            status: "ACTIVE",
            stripeCustomerId: "cus_1",
            stripeSubscriptionId: "sub_1",
            stripePriceId: "price_ent",
            cancelAtPeriodEnd: false,
            currentPeriodEnd: new Date(1_800_000_000_000),
        });
    });

    it("fills the row the checkout action made", async () => {
        atStripe.sub_1 = { status: "active" };
        stored(null, "ACTIVE", "FREE");
        await deliver("checkout.session.completed", checkout());
        expect(row).toMatchObject({
            plan: "PRO",
            stripeSubscriptionId: "sub_1",
        });
    });

    it("finds the workspace by the reference when there is no metadata", async () => {
        atStripe.sub_1 = { status: "active" };
        await deliver(
            "checkout.session.completed",
            checkout({ metadata: null, subscription: { id: "sub_1" } }),
        );
        expect(row).toMatchObject({ workspaceId: "w1", plan: "PRO" });
    });

    it.each([
        ["a one-off payment", { mode: "payment" }],
        ["no subscription", { subscription: null }],
        ["no workspace reference", { metadata: {}, client_reference_id: null }],
        ["a subscription Stripe does not have", { subscription: "sub_gone" }],
    ])("changes nothing for %s", async (_name, overrides) => {
        atStripe.sub_1 = { status: "active" };
        expect(
            await deliver("checkout.session.completed", checkout(overrides)),
        ).toEqual(HANDLED);
        expect(row).toBeNull();
    });

    it("keeps the live subscription and reports a second one for a refund", async () => {
        atStripe.sub_1 = { status: "active" };
        atStripe.sub_2 = { status: "active", price: "price_ent" };
        stored("sub_1");
        await deliver(
            "checkout.session.completed",
            checkout({ subscription: "sub_2" }),
        );
        expect(row).toMatchObject({
            plan: "PRO",
            stripeSubscriptionId: "sub_1",
        });
        expect(reportError).toHaveBeenCalledWith(
            expect.stringContaining("refund"),
            expect.objectContaining({
                message: expect.stringContaining("sub_2"),
            }),
        );
    });

    it.each([
        ["has ended", { status: "canceled" }],
        ["is gone from Stripe", undefined],
    ])(
        "replaces a subscription stored as live that %s",
        async (_name, previous) => {
            // Its own "deleted" event is still on the way.
            if (previous) atStripe.sub_1 = previous;
            atStripe.sub_2 = { status: "active", price: "price_ent" };
            stored("sub_1");
            await deliver(
                "checkout.session.completed",
                checkout({ subscription: "sub_2" }),
            );
            expect(row).toMatchObject({
                plan: "ENTERPRISE",
                status: "ACTIVE",
                stripeSubscriptionId: "sub_2",
            });
            expect(reportError).not.toHaveBeenCalled();
        },
    );
});

describe("customer.subscription.updated", () => {
    it.each([
        ["past_due", "PAST_DUE"],
        ["active", "ACTIVE"],
    ])("stores the status %s as %s", async (status, expected) => {
        atStripe.sub_1 = { status, workspaceId: "w1" };
        stored("sub_1", "TRIALING");
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_1"),
        );
        expect(row).toMatchObject({ plan: "PRO", status: expected });
    });

    it("notes a cancellation booked in the billing portal", async () => {
        atStripe.sub_1 = {
            status: "active",
            workspaceId: "w1",
            cancelAt: 1_800_000_000,
        };
        stored("sub_1");
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_1"),
        );
        expect(row).toMatchObject({ plan: "PRO", cancelAtPeriodEnd: true });
    });

    it("finds the workspace by the stored id when there is no metadata", async () => {
        atStripe.sub_1 = { status: "active", price: "price_ent" };
        stored("sub_1");
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_1"),
        );
        expect(row).toMatchObject({ plan: "ENTERPRISE" });
    });

    it("acknowledges a subscription of no workspace here", async () => {
        atStripe.sub_9 = { status: "active" };
        stored("sub_1");
        const before = row;
        expect(
            await deliver(
                "customer.subscription.updated",
                subscriptionObject("sub_9"),
            ),
        ).toEqual(HANDLED);
        expect(row).toEqual(before);
    });

    it.each([
        ["known here to have ended", "CANCELED", "FREE"],
        ["that ended, though stored as live", "ACTIVE", "PRO"],
    ])("takes a new subscription over one %s", async (_name, status, plan) => {
        atStripe.sub_1 = { status: "canceled", workspaceId: "w1" };
        atStripe.sub_2 = {
            status: "active",
            price: "price_ent",
            workspaceId: "w1",
        };
        stored("sub_1", status, plan);
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_2"),
        );
        expect(row).toMatchObject({
            plan: "ENTERPRISE",
            status: "ACTIVE",
            stripeSubscriptionId: "sub_2",
        });
    });

    it("ignores a subscription the workspace has replaced", async () => {
        atStripe.sub_old = { status: "past_due", workspaceId: "w1" };
        atStripe.sub_1 = { status: "active", workspaceId: "w1" };
        stored("sub_1");
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_old"),
        );
        expect(row).toMatchObject({
            status: "ACTIVE",
            stripeSubscriptionId: "sub_1",
        });
    });
});

describe("customer.subscription.deleted", () => {
    it("drops the workspace to Free", async () => {
        atStripe.sub_1 = { status: "canceled", workspaceId: "w1" };
        stored("sub_1");
        await deliver(
            "customer.subscription.deleted",
            subscriptionObject("sub_1"),
        );
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });
    });

    it("drops it to Free when Stripe has no such object any more", async () => {
        atStripe.sub_1 = { status: "active", workspaceId: "w1" };
        const snapshot = subscriptionObject("sub_1");
        delete atStripe.sub_1;
        stored("sub_1");
        await deliver("customer.subscription.deleted", snapshot);
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });
    });

    it("leaves the plan alone when a replaced subscription ends", async () => {
        atStripe.sub_old = { status: "canceled", workspaceId: "w1" };
        stored("sub_1", "ACTIVE", "ENTERPRISE");
        await deliver(
            "customer.subscription.deleted",
            subscriptionObject("sub_old"),
        );
        expect(row).toMatchObject({ plan: "ENTERPRISE", status: "ACTIVE" });
    });
});

describe("delivery order", () => {
    it("does not bring a plan back when an old update arrives last", async () => {
        atStripe.sub_1 = { status: "active", workspaceId: "w1" };
        stored("sub_1");
        const oldUpdate = subscriptionObject("sub_1");

        atStripe.sub_1.status = "canceled";
        await deliver(
            "customer.subscription.deleted",
            subscriptionObject("sub_1"),
        );
        await deliver("customer.subscription.updated", oldUpdate);
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });
    });

    it("applies an update that arrives before its checkout", async () => {
        atStripe.sub_1 = { status: "active", workspaceId: "w1" };
        await deliver(
            "customer.subscription.updated",
            subscriptionObject("sub_1"),
        );
        await deliver("checkout.session.completed", checkout());
        expect(row).toMatchObject({
            plan: "PRO",
            stripeSubscriptionId: "sub_1",
        });
        expect(reportError).not.toHaveBeenCalled();
    });
});

describe("deliveries of the same event", () => {
    it("applies it once", async () => {
        atStripe.sub_1 = { status: "active" };
        await deliver("checkout.session.completed", checkout(), {
            id: "evt_same",
        });
        const reads = retrieve.mock.calls.length;
        expect(
            await deliver("checkout.session.completed", checkout(), {
                id: "evt_same",
            }),
        ).toEqual({
            status: 200,
            body: JSON.stringify({ received: true, duplicate: true }),
        });
        expect(retrieve.mock.calls).toHaveLength(reads);
        expect(db.subscription.create).toHaveBeenCalledTimes(1);
    });

    it("asks for a retry after a failure, and the retry works", async () => {
        atStripe.sub_1 = { status: "active" };
        retrieve.mockRejectedValueOnce(new Error("Stripe is down"));
        expect(
            await deliver("checkout.session.completed", checkout(), {
                id: "evt_retry",
            }),
        ).toMatchObject({ status: 500 });
        expect(row).toBeNull();

        expect(
            await deliver("checkout.session.completed", checkout(), {
                id: "evt_retry",
            }),
        ).toEqual(HANDLED);
        expect(row).toMatchObject({ plan: "PRO" });
    });

    // Any 5xx makes Stripe send it again. Only a duplicate may be a 200, so
    // the error is a real Prisma one with another code.
    it("asks for a retry when it cannot tell whether this is a repeat", async () => {
        db.stripeWebhookEvent.findUnique.mockRejectedValue(
            prismaError("P2024"),
        );
        atStripe.sub_1 = { status: "active" };
        const { status } = await deliver(
            "checkout.session.completed",
            checkout(),
        );
        expect(status).toBeGreaterThanOrEqual(500);
        expect(row).toBeNull();
        expect(ledger.size).toBe(0);
    });
});
