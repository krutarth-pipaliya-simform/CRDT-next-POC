import { Prisma } from "@prisma/client";
import Stripe from "stripe";

import { env } from "@/lib/env";
import { reportError } from "@/lib/report-error";
import { db, resetDb } from "@/test/mock-db";

import { POST } from "./route";

// Interrupted and repeated deliveries, and events for a deleted workspace.
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/env", () => ({ env: {} }));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/url", () => ({
    getAppUrl: async () => "https://app.test",
}));

const SECRET = "whsec_test";
const stripe = new Stripe("sk_test_unit");
const retrieve = jest.spyOn(stripe.subscriptions, "retrieve");
const cancel = jest.spyOn(stripe.subscriptions, "cancel");

const knownError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError(code, {
        code,
        clientVersion: "test",
    });

let ledger: Set<string>;
let status: string;

const subscription = () => ({
    id: "sub_1",
    object: "subscription",
    status,
    customer: "cus_1",
    metadata: { workspaceId: "w1" },
    cancel_at_period_end: false,
    cancel_at: null,
    items: { data: [{ price: { id: "price_pro" } }] },
});

const checkout = (successUrl = "https://app.test/w1/settings/billing") => ({
    object: "checkout.session",
    mode: "subscription",
    subscription: "sub_1",
    metadata: { workspaceId: "w1" },
    client_reference_id: "w1",
    success_url: successUrl,
});

async function deliver(type: string, object: object, id = "evt_1") {
    const payload = JSON.stringify({ id, type, data: { object } });
    const response = await POST(
        new Request("http://app.test/api/webhooks/stripe", {
            method: "POST",
            body: payload,
            headers: {
                "stripe-signature": stripe.webhooks.generateTestHeaderString({
                    payload,
                    secret: SECRET,
                }),
            },
        }),
    );
    return { status: response.status, body: await response.text() };
}
const paid = () => deliver("checkout.session.completed", checkout());

const HANDLED = { status: 200, body: '{"received":true,"handled":true}' };
const DUPLICATE = { status: 200, body: '{"received":true,"duplicate":true}' };

beforeEach(() => {
    resetDb();
    globalThis.stripeClient = stripe;
    Object.assign(env, {
        STRIPE_SECRET_KEY: "sk_test_unit",
        STRIPE_WEBHOOK_SECRET: SECRET,
        STRIPE_PRO_PRICE_ID: "price_pro",
    });

    ledger = new Set();
    status = "active";
    retrieve.mockImplementation((async () => subscription()) as never);
    cancel.mockImplementation((async () => {
        status = "canceled";
    }) as never);

    db.stripeWebhookEvent.findUnique.mockImplementation(async ({ where }) =>
        ledger.has(where.id) ? { id: where.id } : null,
    );
    db.stripeWebhookEvent.create.mockImplementation(async ({ data }) => {
        if (ledger.has(data.id)) throw knownError("P2002");
        ledger.add(data.id);
    });
    // The workspace exists, and its row takes the write.
    db.subscription.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
    globalThis.stripeClient = undefined;
});

describe("an event Stripe sends again", () => {
    it("is not recorded until its work is done", async () => {
        db.subscription.updateMany.mockImplementation(async () => {
            expect(ledger.size).toBe(0);
            return { count: 1 };
        });
        expect(await paid()).toEqual(HANDLED);
        expect(ledger).toEqual(new Set(["evt_1"]));
    });

    it("is applied after the first delivery died half-way", async () => {
        // The process stops while it waits for Stripe: nothing after it runs.
        retrieve.mockImplementationOnce((() => new Promise(() => {})) as never);
        void paid();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(retrieve).toHaveBeenCalledTimes(1);

        expect(await paid()).toEqual(HANDLED);
        expect(db.subscription.updateMany).toHaveBeenCalledTimes(1);
    });

    it("is applied after a failure while the database was away", async () => {
        db.stripeWebhookEvent.delete.mockRejectedValue(new Error("db down"));
        db.subscription.updateMany.mockRejectedValueOnce(new Error("db down"));
        expect(await paid()).toMatchObject({ status: 500 });
        expect(await paid()).toEqual(HANDLED);
    });

    it("does nothing once it has been applied", async () => {
        await paid();
        retrieve.mockClear();
        expect(await paid()).toEqual(DUPLICATE);
        expect(retrieve).not.toHaveBeenCalled();
        expect(db.subscription.updateMany).toHaveBeenCalledTimes(1);
    });

    it("may arrive twice at once", async () => {
        expect(await Promise.all([paid(), paid()])).toEqual([HANDLED, HANDLED]);
        expect(ledger.size).toBe(1);
        expect(reportError).not.toHaveBeenCalled();
    });

    it("is asked for again when the ledger cannot be read", async () => {
        db.stripeWebhookEvent.findUnique.mockRejectedValue(new Error("down"));
        expect(await paid()).toMatchObject({ status: 500 });
        expect(retrieve).not.toHaveBeenCalled();
    });

    it("counts as done when only recording it fails", async () => {
        db.stripeWebhookEvent.create.mockRejectedValue(new Error("down"));
        expect(await paid()).toEqual(HANDLED);
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});

describe("a delivery that read an old state and stalled", () => {
    let row: { plan: string; status: string };
    beforeEach(() => {
        row = { plan: "PRO", status: "ACTIVE" };
        db.subscription.updateMany.mockImplementation(async ({ data }) => {
            row = { ...row, ...data };
            return { count: 1 };
        });
    });

    it("ends on what Stripe says now", async () => {
        const old = subscription();
        let release = () => {};
        retrieve.mockImplementationOnce(
            (() =>
                new Promise((resolve) => {
                    release = () => resolve(old);
                })) as never,
        );
        const stalled = deliver("customer.subscription.updated", old, "evt_a");
        await new Promise((resolve) => setTimeout(resolve, 20));

        status = "canceled";
        await deliver("customer.subscription.deleted", subscription(), "evt_b");
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });

        release();
        expect(await stalled).toEqual(HANDLED);
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });
    });

    it("ends on Free when Stripe lost the subscription meanwhile", async () => {
        retrieve
            .mockResolvedValueOnce(subscription() as never)
            .mockRejectedValueOnce(
                Object.assign(new Error("gone"), { code: "resource_missing" }),
            );
        expect(await paid()).toEqual(HANDLED);
        expect(row).toMatchObject({ plan: "FREE", status: "CANCELED" });
    });

    it("leaves one that keeps changing to a retry", async () => {
        let turn = 0;
        retrieve.mockImplementation((async () => {
            status = turn++ % 2 ? "active" : "past_due";
            return subscription();
        }) as never);
        expect(await paid()).toMatchObject({ status: 500 });
        expect(ledger.size).toBe(0);
    });
});

it("keeps the plan of a workspace that was paid for twice, and reports it", async () => {
    db.subscription.findUnique.mockResolvedValue({
        status: "ACTIVE",
        stripeSubscriptionId: "sub_first",
    });
    expect(await paid()).toEqual(HANDLED);
    expect(db.subscription.updateMany).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledWith(
        expect.stringContaining("duplicate subscription"),
        expect.objectContaining({ message: "sub_1 for workspace w1" }),
    );
});

describe("a workspace that no longer exists", () => {
    beforeEach(() => {
        db.subscription.findUnique.mockResolvedValue(null);
        db.subscription.updateMany.mockResolvedValue({ count: 0 });
        db.subscription.create.mockRejectedValue(knownError("P2003"));
    });

    it("cancels a checkout paid after the deletion and asks for a refund", async () => {
        expect(await paid()).toEqual(HANDLED);
        expect(cancel).toHaveBeenCalledWith(
            "sub_1",
            { prorate: false, invoice_now: false },
            expect.anything(),
        );
        expect(reportError).toHaveBeenCalledWith(
            expect.stringContaining("refund"),
            expect.objectContaining({
                message: expect.stringContaining("sub_1"),
            }),
        );
    });

    it("is asked for again when that cancellation fails", async () => {
        cancel.mockRejectedValueOnce(new Error("Stripe is down"));
        expect(await paid()).toMatchObject({ status: 500 });
        expect(await paid()).toEqual(HANDLED);
        expect(cancel).toHaveBeenCalledTimes(2);
    });

    it.each([
        "https://other.test/w1/x",
        "https://app.test.evil.io/w1/x",
        "https://app.test/w2/settings/billing",
    ])(
        "never cancels a checkout another app opened (%s)",
        async (successUrl) => {
            expect(
                await deliver(
                    "checkout.session.completed",
                    checkout(successUrl),
                ),
            ).toEqual(HANDLED);
            expect(cancel).not.toHaveBeenCalled();
            expect(reportError).toHaveBeenCalledTimes(1);
        },
    );

    it.each(["checkout.session.completed", "customer.subscription.deleted"])(
        "acknowledges %s about a subscription that has ended",
        async (type) => {
            status = "canceled";
            const object = type.startsWith("checkout")
                ? checkout()
                : subscription();
            expect(await deliver(type, object)).toEqual(HANDLED);
            expect(cancel).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        },
    );

    it("acknowledges and reports an update of a live subscription", async () => {
        expect(
            await deliver("customer.subscription.updated", subscription()),
        ).toEqual(HANDLED);
        expect(cancel).not.toHaveBeenCalled();
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});
