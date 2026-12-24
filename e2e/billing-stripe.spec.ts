import {
    expect,
    test,
    type APIRequestContext,
    type Page,
} from "@playwright/test";

import { db } from "@/lib/db";

import { createVerifiedUser, signIn } from "./fixtures/accounts";
import { STRIPE_ENV, STRIPE_STUB_URL } from "./fixtures/stripe-config";
import { expectStripeStub, postWebhook } from "./fixtures/stripe-webhook";

const PRO = STRIPE_ENV.STRIPE_PRO_PRICE_ID;
const ENTERPRISE = STRIPE_ENV.STRIPE_ENTERPRISE_PRICE_ID;

interface StubRequest {
    method: string;
    path: string;
    params: Record<string, string>;
}

interface StubSubscription {
    id: string;
    customer: string;
    items: { data: { id: string }[] };
}

/**
 * FR-19 to FR-21 against a local stand-in for Stripe (fixtures/stripe-server.mjs).
 * The app's requests go to the stub; the webhooks come from the test, signed
 * with the test secret. Nothing here reaches the real Stripe.
 */
test.describe("Buying, changing and cancelling a plan", () => {
    // Several full page loads each, which a cold `next dev` compiles first.
    test.describe.configure({ timeout: 120_000 });

    let admin: { id: string; email: string };
    let workspaceId: string;
    let eventIds: string[];

    test.beforeEach(async ({ request }) => {
        eventIds = [];
        await expectStripeStub(request);

        admin = await createVerifiedUser("Stripe Admin");
        const workspace = await db.workspace.create({
            data: {
                name: "Stripe Workspace",
                members: { create: { userId: admin.id, role: "ADMIN" } },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterEach(async () => {
        await db.stripeWebhookEvent.deleteMany({
            where: { id: { in: eventIds } },
        });
        if (admin) {
            await db.workspace.deleteMany({
                where: { members: { some: { userId: admin.id } } },
            });
            await db.user.deleteMany({ where: { id: admin.id } });
        }
    });

    /** Posts an event and notes its id, so its record can be removed. */
    function sendEvent(
        request: APIRequestContext,
        type: string,
        object: object,
        options: { id?: string; secret?: string } = {},
    ) {
        const id = options.id ?? `evt_${crypto.randomUUID()}`;
        eventIds.push(id);
        return postWebhook(request, type, object, { ...options, id });
    }

    async function expectHandled(
        response: Awaited<ReturnType<typeof sendEvent>>,
    ) {
        expect(response.status()).toBe(200);
        expect(await response.json()).toEqual({
            received: true,
            handled: true,
        });
    }

    /** What the app sent to `path`, oldest first, for one customer or object. */
    async function sentTo(
        request: APIRequestContext,
        method: string,
        path: string,
        matches: (params: Record<string, string>) => boolean = () => true,
    ) {
        const response = await request.get(`${STRIPE_STUB_URL}/stub/requests`);
        const all: StubRequest[] = await response.json();
        return all
            .filter((sent) => sent.method === method && sent.path === path)
            .map((sent) => sent.params)
            .filter(matches);
    }

    /** A workspace that already pays: in Stripe, and here through a webhook. */
    async function startPaid(request: APIRequestContext, price: string) {
        const created = await request.post(
            `${STRIPE_STUB_URL}/stub/subscriptions`,
            {
                data: {
                    customer: `cus_${crypto.randomUUID()}`,
                    price,
                    workspaceId,
                },
            },
        );
        const subscription: StubSubscription = await created.json();
        await expectHandled(
            await sendEvent(
                request,
                "customer.subscription.updated",
                subscription,
            ),
        );
        return subscription;
    }

    async function openBilling(page: Page) {
        await signIn(page, admin.email);
        await page.goto(`/${workspaceId}/settings/billing`);
    }

    async function expectPlan(page: Page, plan: string) {
        await expect(page.getByTestId("current-plan")).toHaveAttribute(
            "data-plan",
            plan,
        );
    }

    test("checkout turns Pro on once the signed webhook arrives", async ({
        page,
        request,
    }) => {
        await openBilling(page);
        await expectPlan(page, "FREE");
        await page.getByTestId("upgrade-button").click();

        // On the hosted page, after which the browser returns to the app.
        await expect(
            page.getByRole("heading", { name: "Stub checkout" }),
        ).toBeVisible({ timeout: 15000 });
        const [customer] = await sentTo(
            request,
            "POST",
            "/v1/customers",
            (params) => params["metadata[workspaceId]"] === workspaceId,
        );
        expect(customer).toMatchObject({
            name: "Stripe Workspace",
            email: admin.email,
        });
        const checkouts = await sentTo(
            request,
            "POST",
            "/v1/checkout/sessions",
            (params) => params.client_reference_id === workspaceId,
        );
        expect(checkouts).toHaveLength(1);
        const row = await db.subscription.findUniqueOrThrow({
            where: { workspaceId },
        });
        expect(checkouts[0]).toMatchObject({
            mode: "subscription",
            customer: row.stripeCustomerId,
            "line_items[0][price]": PRO,
            "line_items[0][quantity]": "1",
            "metadata[workspaceId]": workspaceId,
            "subscription_data[metadata][workspaceId]": workspaceId,
        });

        await page.getByRole("button", { name: "Pay" }).click();
        await expect(page.getByTestId("checkout-success")).toContainText(
            "The Pro plan activates as soon as Stripe confirms",
        );
        // Coming back from Checkout proves nothing by itself.
        await expectPlan(page, "FREE");

        const subscriptions = await request.get(
            `${STRIPE_STUB_URL}/v1/subscriptions?customer=${row.stripeCustomerId}`,
            {
                headers: {
                    authorization: `Bearer ${STRIPE_ENV.STRIPE_SECRET_KEY}`,
                },
            },
        );
        const [subscription] = (await subscriptions.json()).data;
        const event = {
            object: "checkout.session",
            mode: "subscription",
            subscription: subscription.id,
            client_reference_id: workspaceId,
            metadata: { workspaceId },
        };
        const id = `evt_${crypto.randomUUID()}`;
        await expectHandled(
            await sendEvent(request, "checkout.session.completed", event, {
                id,
            }),
        );
        // Stripe may deliver the same event twice.
        const again = await sendEvent(
            request,
            "checkout.session.completed",
            event,
            { id },
        );
        expect(await again.json()).toEqual({ received: true, duplicate: true });

        await page.reload();
        await expectPlan(page, "PRO");
        await expect(page.getByTestId("current-plan")).toContainText(
            "Active · renews",
        );
        await expect(page.getByTestId("cancel-plan-button")).toBeEnabled();
    });

    test("backing out of checkout changes nothing", async ({ page }) => {
        await openBilling(page);
        await page.getByTestId("upgrade-button").click();
        await page
            .getByRole("link", { name: "Back" })
            .click({ timeout: 15000 });

        await expect(page.getByTestId("checkout-cancelled")).toContainText(
            "This workspace is unchanged",
        );
        await expectPlan(page, "FREE");
    });

    test("refuses a webhook that Stripe did not sign", async ({
        page,
        request,
    }) => {
        const created = await request.post(
            `${STRIPE_STUB_URL}/stub/subscriptions`,
            {
                data: {
                    customer: `cus_${crypto.randomUUID()}`,
                    price: ENTERPRISE,
                    workspaceId,
                },
            },
        );
        const subscription: StubSubscription = await created.json();

        const forged = await sendEvent(
            request,
            "customer.subscription.updated",
            subscription,
            { secret: "whsec_someone_else" },
        );
        expect(forged.status()).toBe(400);
        expect(await forged.text()).toBe("Invalid signature");

        const unsigned = await request.post("/api/webhooks/stripe", {
            data: { type: "customer.subscription.updated" },
        });
        expect(unsigned.status()).toBe(400);
        expect(await unsigned.text()).toBe("Missing stripe-signature header");

        expect(
            await db.stripeWebhookEvent.count({
                where: { id: { in: eventIds } },
            }),
        ).toBe(0);
        await openBilling(page);
        await expectPlan(page, "FREE");

        // The same event does count once it is signed properly.
        await expectHandled(
            await sendEvent(
                request,
                "customer.subscription.updated",
                subscription,
            ),
        );
        await page.reload();
        await expectPlan(page, "ENTERPRISE");
    });

    test("switches between Pro and Enterprise in place", async ({
        page,
        request,
    }) => {
        const subscription = await startPaid(request, PRO);
        const path = `/v1/subscriptions/${subscription.id}`;
        const item = subscription.items.data[0].id;
        await openBilling(page);
        await expectPlan(page, "PRO");
        await expect(page.getByTestId("billing-history-locked")).toBeVisible();

        await page
            .getByRole("button", { name: "Upgrade to Enterprise" })
            .click();
        await expect(page.getByTestId("billing-notice")).toContainText(
            "Upgraded to Enterprise",
        );
        await expectPlan(page, "ENTERPRISE");
        expect(await sentTo(request, "POST", path)).toEqual([
            {
                "items[0][id]": item,
                "items[0][price]": ENTERPRISE,
                proration_behavior: "always_invoice",
                payment_behavior: "pending_if_incomplete",
            },
        ]);
        // The prorated invoice shows in the history Enterprise unlocks.
        await expect(page.getByTestId("invoice-history")).toContainText(
            "$37.00",
        );

        await page.getByRole("button", { name: "Switch to Pro" }).click();
        await expect(page.getByTestId("billing-notice")).toContainText(
            "Switched to Pro",
        );
        await expectPlan(page, "PRO");
        expect((await sentTo(request, "POST", path))[1]).toEqual({
            "items[0][id]": item,
            "items[0][price]": PRO,
            proration_behavior: "create_prorations",
        });

        await page.reload();
        await expectPlan(page, "PRO");
    });

    test("cancels at the period's end, can be taken back, then drops to Free", async ({
        page,
        request,
    }) => {
        const subscription = await startPaid(request, PRO);
        const path = `/v1/subscriptions/${subscription.id}`;
        await openBilling(page);
        const plan = page.getByTestId("current-plan");
        await expect(plan).toContainText("Active · renews");

        const cancel = async () => {
            await page.getByTestId("cancel-plan-button").click();
            await page.getByTestId("confirm-cancel-plan").click();
            await expect(page.getByTestId("billing-notice")).toContainText(
                "then this workspace moves to Free",
            );
            await expect(plan).toContainText("Active · ends");
        };

        await cancel();
        await expectPlan(page, "PRO");
        await page.getByTestId("resume-plan-button").click();
        await expect(page.getByTestId("billing-notice")).toContainText(
            "Pro will renew as usual",
        );
        await expect(plan).toContainText("Active · renews");
        await cancel();
        expect(await sentTo(request, "POST", path)).toEqual([
            { cancel_at_period_end: "true" },
            { cancel_at_period_end: "false" },
            { cancel_at_period_end: "true" },
        ]);

        // The period runs out: Stripe ends the subscription and says so.
        const ended = await request.post(
            `${STRIPE_STUB_URL}/stub/subscriptions/${subscription.id}/end`,
        );
        await expectHandled(
            await sendEvent(
                request,
                "customer.subscription.deleted",
                await ended.json(),
            ),
        );
        await page.reload();
        await expectPlan(page, "FREE");
        await expect(plan).toContainText("Cancelled");
        await expect(page.getByTestId("upgrade-button")).toBeEnabled();
    });

    /** Opens the deletion question of a paying workspace. */
    async function askToDelete(page: Page) {
        await signIn(page, admin.email);
        await page.goto(`/${workspaceId}/settings`);
        await page.getByRole("button", { name: "Delete workspace" }).click();
        const question = page.getByRole("group", { name: /Are you sure/ });
        await expect(question).toContainText("The Pro plan ends at once.");
        await expect(question).toContainText("is not refunded");
        return question;
    }

    async function statusAtStripe(request: APIRequestContext, id: string) {
        const response = await request.get(
            `${STRIPE_STUB_URL}/v1/subscriptions/${id}`,
            {
                headers: {
                    authorization: `Bearer ${STRIPE_ENV.STRIPE_SECRET_KEY}`,
                },
            },
        );
        return (await response.json()).status;
    }

    test("deleting a paying workspace cancels its plan at Stripe", async ({
        page,
        request,
    }) => {
        const subscription = await startPaid(request, PRO);
        const question = await askToDelete(page);
        expect(await statusAtStripe(request, subscription.id)).toBe("active");

        await question.getByRole("button", { name: /^Yes/ }).click();
        await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15000 });
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible();
        await expect(page.getByText("Stripe Workspace")).toHaveCount(0);

        // At once, and with no credit for the time left.
        expect(
            await sentTo(
                request,
                "DELETE",
                `/v1/subscriptions/${subscription.id}`,
            ),
        ).toEqual([{ prorate: "false", invoice_now: "false" }]);
        expect(await statusAtStripe(request, subscription.id)).toBe("canceled");
        expect(await db.workspace.count({ where: { id: workspaceId } })).toBe(
            0,
        );

        // Stripe's news of it finds no workspace, and must not be retried.
        await expectHandled(
            await sendEvent(
                request,
                "customer.subscription.deleted",
                subscription,
            ),
        );
    });

    test("deletes nothing when Stripe will not cancel the plan", async ({
        page,
        request,
    }) => {
        const subscription = await startPaid(request, PRO);
        const locked = await request.post(
            `${STRIPE_STUB_URL}/stub/subscriptions/${subscription.id}/lock`,
        );
        expect(locked.ok()).toBe(true);
        const question = await askToDelete(page);
        await question.getByRole("button", { name: /^Yes/ }).click();

        await expect(question.getByRole("alert")).toHaveText(
            /^Stripe did not let us stop this workspace's billing\. Nothing was deleted\./,
            { timeout: 15000 },
        );
        expect(await statusAtStripe(request, subscription.id)).toBe("active");
        await page.goto(`/${workspaceId}/settings/billing`);
        await expectPlan(page, "PRO");
    });
});
