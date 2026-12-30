import { revalidatePath } from "next/cache";

import { changeSubscriptionPlanAction } from "@/features/billing/actions/change-subscription-plan";
import { createCheckoutSessionAction } from "@/features/billing/actions/create-checkout-session";
import { createPortalSessionAction } from "@/features/billing/actions/create-portal-session";
import { setCancelAtPeriodEndAction } from "@/features/billing/actions/set-cancel-at-period-end";
import { getBillingHistory } from "@/features/billing/queries/get-billing-history";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getStripeContext } from "@/lib/stripe";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/url", () => ({ getAppUrl: async () => "https://app.test" }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/stripe", () => ({
    ...jest.requireActual("@/lib/stripe"),
    getStripeContext: jest.fn(),
    planForPriceId: (id: string) => (id === "price_ent" ? "ENTERPRISE" : "PRO"),
}));

const stripe = {
    subscriptions: { retrieve: jest.fn(), update: jest.fn(), list: jest.fn() },
    checkout: {
        sessions: { list: jest.fn(), expire: jest.fn(), create: jest.fn() },
    },
    customers: { create: jest.fn() },
    billingPortal: { sessions: { create: jest.fn() } },
    invoices: { list: jest.fn() },
    charges: { list: jest.fn() },
};

function configureStripe(enterprisePriceId: string | null = "price_ent") {
    jest.mocked(getStripeContext).mockReturnValue({
        success: true,
        data: {
            stripe,
            proPriceId: "price_pro",
            enterprisePriceId,
            webhookSecret: "whsec",
        },
    } as unknown as ReturnType<typeof getStripeContext>);
}

const paid = (overrides: object = {}) => ({
    workspaceId: "w1",
    plan: "PRO",
    status: "ACTIVE",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    ...overrides,
});

/** What Stripe answers for the subscription. */
const atStripe = (overrides: object = {}, price = "price_pro") => ({
    id: "sub_1",
    status: "active",
    customer: "cus_1",
    cancel_at_period_end: false,
    cancel_at: null,
    items: {
        data: [
            {
                id: "si_1",
                price: { id: price },
                current_period_end: 1_800_000_000,
            },
        ],
    },
    ...overrides,
});

beforeEach(() => {
    resetDb();
    for (const group of [
        stripe.subscriptions,
        stripe.checkout.sessions,
        stripe.customers,
        stripe.billingPortal.sessions,
        stripe.invoices,
        stripe.charges,
    ]) {
        Object.values(group).forEach((method) => method.mockReset());
    }
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("ADMIN");
    configureStripe();
    db.subscription.findUnique.mockResolvedValue(paid());
    db.workspace.findUnique.mockResolvedValue({ id: "w1", name: "Pit wall" });
});

function expectNothingHappened() {
    for (const method of [
        stripe.subscriptions.update,
        stripe.checkout.sessions.create,
        stripe.customers.create,
        stripe.billingPortal.sessions.create,
        db.subscription.createMany,
        db.subscription.updateMany,
        db.subscription.upsert,
        revalidatePath,
    ]) {
        expect(method).not.toHaveBeenCalled();
    }
}

type Action = (input: unknown) => Promise<{ success: boolean }>;
describe.each<[string, Action, object]>([
    [
        "change plan",
        changeSubscriptionPlanAction,
        { workspaceId: "w1", plan: "ENTERPRISE", status: "ACTIVE" },
    ],
    ["checkout", createCheckoutSessionAction, { workspaceId: "w1" }],
    ["portal", createPortalSessionAction, { workspaceId: "w1" }],
    ["cancel", setCancelAtPeriodEndAction, { workspaceId: "w1", cancel: true }],
])("%s", (_name, action, input) => {
    afterEach(expectNothingHappened);

    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect(await action(input)).toEqual({
            success: false,
            error: "Unauthorized",
        });
    });

    it.each(["MEMBER" as const, "GUEST" as const, null])(
        "refuses the role %s",
        async (role) => {
            jest.mocked(getWorkspaceRole).mockResolvedValue(role);
            expect(await action(input)).toEqual({
                success: false,
                error: "Only workspace admins can manage billing",
            });
            expect(getWorkspaceRole).toHaveBeenCalledWith("w1");
        },
    );

    it("refuses input without a workspace", async () => {
        expect(await action({ ...input, workspaceId: "" })).toEqual({
            success: false,
            error: "Workspace ID is required",
        });
    });

    it("says when Stripe is not configured", async () => {
        jest.mocked(getStripeContext).mockReturnValue({
            success: false,
            error: "Billing is not configured.",
        });
        expect(await action(input)).toEqual({
            success: false,
            error: "Billing is not configured.",
        });
    });
});

describe("changeSubscriptionPlanAction", () => {
    const change = (plan: string, status = "ACTIVE") =>
        changeSubscriptionPlanAction({ workspaceId: "w1", plan, status });

    it("charges an upgrade now, and only grants it once paid", async () => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        stripe.subscriptions.update.mockResolvedValue(
            atStripe({}, "price_ent"),
        );
        expect(await change("ENTERPRISE")).toEqual({
            success: true,
            data: { plan: "ENTERPRISE" },
        });
        expect(stripe.subscriptions.update).toHaveBeenCalledWith(
            "sub_1",
            {
                items: [{ id: "si_1", price: "price_ent" }],
                proration_behavior: "always_invoice",
                payment_behavior: "pending_if_incomplete",
            },
            expect.anything(),
        );
        expect(db.subscription.upsert.mock.calls[0][0]).toMatchObject({
            where: { workspaceId: "w1" },
            update: { plan: "ENTERPRISE", stripePriceId: "price_ent" },
        });
        expect(revalidatePath).toHaveBeenCalledWith("/w1", "layout");
    });

    it("credits a downgrade on the next invoice", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ plan: "ENTERPRISE" }),
        );
        stripe.subscriptions.retrieve.mockResolvedValue(
            atStripe({}, "price_ent"),
        );
        stripe.subscriptions.update.mockResolvedValue(atStripe());
        expect((await change("PRO")).success).toBe(true);
        expect(stripe.subscriptions.update).toHaveBeenCalledWith(
            "sub_1",
            {
                items: [{ id: "si_1", price: "price_pro" }],
                proration_behavior: "create_prorations",
            },
            expect.anything(),
        );
    });

    it("keeps the old plan when the upgrade's payment fails", async () => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        stripe.subscriptions.update.mockResolvedValue(
            atStripe({ pending_update: { expires_at: 1 } }),
        );
        expect(await change("ENTERPRISE")).toEqual({
            success: false,
            // It may also still be on its way.
            error: expect.stringMatching(
                /payment for the upgrade has not gone through yet.*still being processed.*once it is paid.*update the card/,
            ),
        });
        expect(db.subscription.upsert.mock.calls[0][0].update.plan).toBe("PRO");
    });

    it.each([
        ["never paid", null, "no active paid plan"],
        ["is on Free", paid({ plan: "FREE" }), "no active paid plan"],
        ["owes a payment", paid({ status: "PAST_DUE" }), "no active paid plan"],
        ["is on that plan", paid({ plan: "ENTERPRISE" }), "already on that"],
    ])("refuses a workspace that %s", async (_name, stored, error) => {
        db.subscription.findUnique.mockResolvedValue(stored);
        expect(await change("ENTERPRISE")).toEqual({
            success: false,
            error: expect.stringContaining(error),
        });
        expectNothingHappened();
    });

    it("refuses Enterprise while it has no price", async () => {
        configureStripe(null);
        expect(await change("ENTERPRISE")).toMatchObject({
            error: expect.stringContaining("not configured"),
        });
        expectNothingHappened();
    });

    const STALE = {
        success: false,
        error: expect.stringMatching(/Nothing was changed.*Reload.*check/),
    };

    it.each([
        ["TRIALING", "ACTIVE"],
        ["ACTIVE", "TRIALING"],
    ])(
        "refuses when the page showed %s and it is %s now",
        async (seen, stored) => {
            db.subscription.findUnique.mockResolvedValue(
                paid({ status: stored }),
            );
            expect(await change("ENTERPRISE", seen)).toEqual(STALE);
            expectNothingHappened();
        },
    );

    it("refuses when only Stripe knows that the trial has ended", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ status: "TRIALING" }),
        );
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        expect(await change("ENTERPRISE", "TRIALING")).toEqual(STALE);
        expect(stripe.subscriptions.update).not.toHaveBeenCalled();
        // Otherwise a reload would show the trial again.
        expect(db.subscription.upsert.mock.calls[0][0].update.status).toBe(
            "ACTIVE",
        );
        expect(revalidatePath).toHaveBeenCalledWith("/w1", "layout");
    });

    it("switches during a trial that is still running", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ status: "TRIALING" }),
        );
        const trial = { status: "trialing" };
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe(trial));
        stripe.subscriptions.update.mockResolvedValue(
            atStripe(trial, "price_ent"),
        );
        expect((await change("ENTERPRISE", "TRIALING")).success).toBe(true);
    });

    it("refuses a status it does not know", async () => {
        expect((await change("ENTERPRISE", "PAID")).success).toBe(false);
        expectNothingHappened();
    });

    it("refuses a subscription with nothing to replace", async () => {
        stripe.subscriptions.retrieve.mockResolvedValue(
            atStripe({ items: { data: [] } }),
        );
        expect((await change("ENTERPRISE")).success).toBe(false);
        expectNothingHappened();
    });

    it.each([
        ["a declined request", { statusCode: 402 }],
        ["bad keys", { statusCode: 401 }],
    ])("says the plan did not change after %s", async (_name, fields) => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        stripe.subscriptions.update.mockRejectedValue(
            Object.assign(new Error("refused"), fields),
        );
        expect(await change("ENTERPRISE")).toEqual({
            success: false,
            error: "Stripe could not change the plan",
        });
        expect(db.subscription.upsert).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("says the plan did not change when Stripe was never asked to", async () => {
        stripe.subscriptions.retrieve.mockRejectedValue(new Error("down"));
        expect(await change("ENTERPRISE")).toEqual({
            success: false,
            error: "Stripe could not change the plan",
        });
        expectNothingHappened();
    });

    it.each([
        ["Stripe does not answer", new Error("timeout")],
        [
            "Stripe breaks down",
            Object.assign(new Error("500"), { statusCode: 500 }),
        ],
        // The SDK's retry of a slow call is turned away like this while
        // Stripe may still be applying the first one.
        [
            "a retry finds the first call still running",
            Object.assign(new Error("in use"), { statusCode: 409 }),
        ],
        [
            "a retry finds the subscription locked",
            Object.assign(new Error("lock"), { statusCode: 429 }),
        ],
    ])("does not claim the plan is unchanged when %s", async (_name, error) => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        stripe.subscriptions.update.mockRejectedValue(error);
        const result = await change("ENTERPRISE");
        expect(result).toEqual({
            success: false,
            error: expect.stringMatching(
                /cannot tell.*may have been charged.*reload/i,
            ),
        });
        expect(db.subscription.upsert).not.toHaveBeenCalled();
    });

    it("does not claim the plan is unchanged when only our write fails", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ plan: "ENTERPRISE" }),
        );
        stripe.subscriptions.retrieve.mockResolvedValue(
            atStripe({}, "price_ent"),
        );
        stripe.subscriptions.update.mockResolvedValue(atStripe());
        db.subscription.upsert.mockRejectedValue(new Error("db down"));
        const result = await change("PRO");
        expect(result).toEqual({
            success: false,
            error: expect.stringMatching(/cannot tell.*reload/i),
        });
        expect(JSON.stringify(result)).not.toContain("charged");
    });

    it("does not keep the person waiting for minutes", async () => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe());
        stripe.subscriptions.update.mockResolvedValue(
            atStripe({}, "price_ent"),
        );
        await change("ENTERPRISE");
        for (const call of [
            stripe.subscriptions.retrieve.mock.calls[0],
            stripe.subscriptions.update.mock.calls[0],
        ]) {
            expect(call.at(-1)).toEqual({
                timeout: 10_000,
                maxNetworkRetries: 1,
            });
        }
    });
});

describe("setCancelAtPeriodEndAction", () => {
    const set = (cancel: boolean) =>
        setCancelAtPeriodEndAction({ workspaceId: "w1", cancel });

    it.each([
        ["cancels", true, {}, { cancel_at_period_end: true }],
        [
            "resumes a cancellation made here",
            false,
            { cancel_at_period_end: true },
            { cancel_at_period_end: false },
        ],
        [
            "resumes a cancellation made in the portal",
            false,
            { cancel_at: 1_800_000_000 },
            { cancel_at: "" },
        ],
    ])("%s", async (_name, cancel, current, params) => {
        stripe.subscriptions.retrieve.mockResolvedValue(atStripe(current));
        stripe.subscriptions.update.mockResolvedValue(
            atStripe({ cancel_at_period_end: cancel }),
        );
        expect(await set(cancel)).toEqual({
            success: true,
            data: { cancelAtPeriodEnd: cancel },
        });
        expect(stripe.subscriptions.update).toHaveBeenCalledWith(
            "sub_1",
            params,
        );
        expect(db.subscription.upsert.mock.calls[0][0].update).toMatchObject({
            plan: "PRO",
            cancelAtPeriodEnd: cancel,
        });
        expect(revalidatePath).toHaveBeenCalledWith("/w1", "layout");
    });

    it.each([
        null,
        paid({ plan: "FREE" }),
        paid({ stripeSubscriptionId: null }),
    ])("has nothing to cancel for %j", async (stored) => {
        db.subscription.findUnique.mockResolvedValue(stored);
        expect(await set(true)).toEqual({
            success: false,
            error: "This workspace has no paid plan to cancel",
        });
        expectNothingHappened();
    });

    it.each([
        [true, "Stripe could not cancel the plan"],
        [false, "Stripe could not resume the plan"],
    ])("says what failed (cancel: %s)", async (cancel, error) => {
        stripe.subscriptions.retrieve.mockRejectedValue(new Error("down"));
        expect(await set(cancel)).toEqual({ success: false, error });
        expectNothingHappened();
    });
});

describe("createCheckoutSessionAction", () => {
    const start = (plan?: string) =>
        createCheckoutSessionAction({ workspaceId: "w1", plan });

    beforeEach(() => {
        // No row until the action stores the new customer.
        db.subscription.findUnique.mockResolvedValue(null);
        db.subscription.createMany.mockImplementation(async ({ data }) => {
            db.subscription.findUnique.mockResolvedValue(data[0]);
        });
        stripe.customers.create.mockResolvedValue({ id: "cus_new" });
        stripe.subscriptions.list.mockResolvedValue({ data: [] });
        stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
        stripe.checkout.sessions.create.mockResolvedValue({
            url: "https://checkout.test/1",
        });
    });

    it("stamps the workspace on the payment, for the webhook", async () => {
        expect(await start("ENTERPRISE")).toEqual({
            success: true,
            data: { url: "https://checkout.test/1" },
        });
        expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                mode: "subscription",
                customer: "cus_new",
                line_items: [{ price: "price_ent", quantity: 1 }],
                client_reference_id: "w1",
                metadata: { workspaceId: "w1" },
                subscription_data: { metadata: { workspaceId: "w1" } },
                success_url:
                    "https://app.test/w1/settings/billing?checkout=success&plan=ENTERPRISE",
                cancel_url:
                    "https://app.test/w1/settings/billing?checkout=cancelled",
            }),
        );
    });

    it("accepts a form, and sells Pro unless told otherwise", async () => {
        const form = new FormData();
        form.set("workspaceId", "w1");
        expect((await createCheckoutSessionAction(form)).success).toBe(true);
        expect(
            stripe.checkout.sessions.create.mock.calls[0][0].line_items,
        ).toEqual([{ price: "price_pro", quantity: 1 }]);
    });

    it("remembers a new customer without granting a plan", async () => {
        await start();
        expect(db.subscription.createMany).toHaveBeenCalledWith({
            data: [{ workspaceId: "w1", stripeCustomerId: "cus_new" }],
            skipDuplicates: true,
        });
        // A row that was already there gets the customer, and only that.
        expect(db.subscription.updateMany).toHaveBeenCalledWith({
            where: { workspaceId: "w1", stripeCustomerId: null },
            data: { stripeCustomerId: "cus_new" },
        });
        expect(db.subscription.upsert).not.toHaveBeenCalled();
    });

    describe("for a workspace that has a Stripe customer", () => {
        beforeEach(() =>
            db.subscription.findUnique.mockResolvedValue(
                paid({ plan: "FREE", status: "CANCELED" }),
            ),
        );

        /** Stripe's lists: by customer, and by status unless it is "all". */
        const listOf =
            (rows: { id: string; customer: string; status: string }[]) =>
            async (query: { customer?: string; status?: string }) => ({
                data: rows.filter(
                    ({ customer, status }) =>
                        (!query.customer || customer === query.customer) &&
                        (query.status === "all" ||
                            status === (query.status ?? status)),
                ),
            });

        it("uses it again and closes checkouts left open", async () => {
            stripe.checkout.sessions.list.mockImplementation(
                listOf([
                    { id: "cs_1", customer: "cus_1", status: "open" },
                    { id: "cs_paid", customer: "cus_1", status: "complete" },
                    { id: "cs_other", customer: "cus_2", status: "open" },
                    { id: "cs_2", customer: "cus_1", status: "open" },
                ]),
            );
            expect((await start()).success).toBe(true);
            expect(stripe.customers.create).not.toHaveBeenCalled();
            expect(stripe.checkout.sessions.expire.mock.calls).toEqual([
                ["cs_1"],
                ["cs_2"],
            ]);
            expect(
                stripe.checkout.sessions.create.mock.calls[0][0].customer,
            ).toBe("cus_1");
        });

        it.each(["active", "trialing", "past_due"])(
            "refuses while Stripe has a subscription we have not seen: %s",
            async (status) => {
                stripe.subscriptions.list.mockImplementation(
                    listOf([
                        { id: "sub_0", customer: "cus_1", status: "canceled" },
                        { id: "sub_1", customer: "cus_1", status },
                    ]),
                );
                expect(await start()).toEqual({
                    success: false,
                    error: expect.stringContaining("still being set up"),
                });
                expectNothingHappened();
            },
        );

        it("is not held up by an ended one, or another customer's", async () => {
            stripe.subscriptions.list.mockImplementation(
                listOf([
                    { id: "sub_0", customer: "cus_1", status: "canceled" },
                    { id: "sub_9", customer: "cus_2", status: "active" },
                ]),
            );
            expect((await start()).success).toBe(true);
        });
    });

    it("refuses a workspace that already pays", async () => {
        db.subscription.findUnique.mockResolvedValue(paid());
        expect(await start("ENTERPRISE")).toMatchObject({
            error: expect.stringContaining("Switch plans instead"),
        });
        expectNothingHappened();
    });

    it("refuses a workspace that is gone", async () => {
        db.workspace.findUnique.mockResolvedValue(null);
        expect(await start()).toEqual({
            success: false,
            error: "Workspace not found",
        });
        expectNothingHappened();
    });

    it("refuses Enterprise while it has no price", async () => {
        configureStripe(null);
        expect((await start("ENTERPRISE")).success).toBe(false);
        expectNothingHappened();
    });

    it.each([
        ["fails", () => Promise.reject(new Error("down"))],
        ["returns no address", () => Promise.resolve({ url: null })],
    ])("reports it when Stripe %s", async (_name, answer) => {
        stripe.checkout.sessions.create.mockImplementation(answer);
        expect((await start()).success).toBe(false);
        expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });
});

describe("createPortalSessionAction", () => {
    it("opens the portal of this workspace's customer", async () => {
        stripe.billingPortal.sessions.create.mockResolvedValue({
            url: "https://portal.test/1",
        });
        const form = new FormData();
        form.set("workspaceId", "w1");
        expect(await createPortalSessionAction(form)).toEqual({
            success: true,
            data: { url: "https://portal.test/1" },
        });
        expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
            customer: "cus_1",
            return_url: "https://app.test/w1/settings/billing",
        });
    });

    it("has nothing to open before the first payment", async () => {
        db.subscription.findUnique.mockResolvedValue({
            stripeCustomerId: null,
        });
        expect(
            await createPortalSessionAction({ workspaceId: "w1" }),
        ).toMatchObject({
            error: expect.stringContaining("no billing history"),
        });
        expectNothingHappened();
    });

    it("reports a Stripe failure", async () => {
        stripe.billingPortal.sessions.create.mockRejectedValue(new Error("x"));
        expect(
            (await createPortalSessionAction({ workspaceId: "w1" })).success,
        ).toBe(false);
    });
});

describe("getBillingHistory", () => {
    it.each(["MEMBER" as const, null])(
        "reads nothing for the role %s",
        async (role) => {
            jest.mocked(getWorkspaceRole).mockResolvedValue(role);
            expect(await getBillingHistory("w1")).toMatchObject({
                status: "unavailable",
            });
            expect(stripe.invoices.list).not.toHaveBeenCalled();
        },
    );

    it("is locked below Enterprise", async () => {
        expect(await getBillingHistory("w1")).toEqual({
            status: "locked",
            requiredPlan: "ENTERPRISE",
        });
        expect(stripe.invoices.list).not.toHaveBeenCalled();
    });

    it("shows invoices and payments even while a payment is due", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ plan: "ENTERPRISE", status: "PAST_DUE" }),
        );
        stripe.invoices.list.mockResolvedValue({
            data: [
                {
                    id: "in_1",
                    number: "A-1",
                    created: 10,
                    // The window for collecting items, not what is paid for.
                    period_start: 10,
                    period_end: 10,
                    lines: {
                        has_more: false,
                        data: [
                            {
                                period: { start: 20, end: 30 },
                                parent: {
                                    subscription_item_details: {
                                        proration: false,
                                    },
                                },
                            },
                        ],
                    },
                    amount_due: 4900,
                    amount_paid: 0,
                    currency: "usd",
                    status: "open",
                    hosted_invoice_url: "https://invoice.test",
                },
            ],
        });
        const charge = {
            created: 40,
            amount: 4900,
            amount_refunded: 0,
            currency: "usd",
            receipt_url: null,
        };
        stripe.charges.list.mockResolvedValue({
            data: [
                {
                    ...charge,
                    id: "ch_1",
                    status: "failed",
                    refunded: false,
                    payment_method_details: {
                        card: { brand: "visa", last4: "0341" },
                    },
                },
                {
                    ...charge,
                    id: "ch_2",
                    status: "succeeded",
                    refunded: true,
                },
            ],
        });

        const history = await getBillingHistory("w1");
        expect(stripe.invoices.list.mock.calls[0][0].customer).toBe("cus_1");
        expect(stripe.charges.list.mock.calls[0][0].customer).toBe("cus_1");
        expect(history).toMatchObject({
            status: "ok",
            invoices: [
                {
                    id: "in_1",
                    createdAt: new Date(10_000),
                    period: {
                        start: new Date(20_000),
                        end: new Date(30_000),
                    },
                    amountDue: 4900,
                    hostedUrl: "https://invoice.test",
                    pdfUrl: null,
                },
            ],
            payments: [
                { status: "failed", cardBrand: "visa", cardLast4: "0341" },
                { status: "refunded", cardBrand: null, cardLast4: null },
            ],
        });
    });

    it("is empty for a paid plan with no Stripe customer", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ plan: "ENTERPRISE", stripeCustomerId: null }),
        );
        expect(await getBillingHistory("w1")).toEqual({
            status: "ok",
            invoices: [],
            payments: [],
        });
    });

    it("says so when Stripe does not answer", async () => {
        db.subscription.findUnique.mockResolvedValue(
            paid({ plan: "ENTERPRISE" }),
        );
        stripe.invoices.list.mockRejectedValue(new Error("down"));
        stripe.charges.list.mockResolvedValue({ data: [] });
        expect(await getBillingHistory("w1")).toMatchObject({
            status: "unavailable",
            reason: expect.stringContaining("Try again"),
        });
    });
});
