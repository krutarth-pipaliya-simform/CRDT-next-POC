import { expect, type APIRequestContext } from "@playwright/test";
import Stripe from "stripe";

import { STRIPE_ENV } from "./stripe-config";

/** Posts an event to the app as Stripe would, signed with the test secret. */
export function postWebhook(
    request: APIRequestContext,
    type: string,
    object: object,
    {
        id = `evt_${crypto.randomUUID()}`,
        secret = STRIPE_ENV.STRIPE_WEBHOOK_SECRET,
    } = {},
) {
    const payload = JSON.stringify({
        id,
        object: "event",
        type,
        data: { object },
    });
    return request.post("/api/webhooks/stripe", {
        data: payload,
        headers: {
            "content-type": "application/json",
            "stripe-signature": Stripe.webhooks.generateTestHeaderString({
                payload,
                secret,
            }),
        },
    });
}

/**
 * Stops the test unless the app uses the stub. A reused dev server may have no
 * Stripe settings, or real ones; only one started with the stub's accepts this
 * signature. The app ignores the event itself.
 */
export async function expectStripeStub(request: APIRequestContext) {
    const probe = await postWebhook(request, "fixture.probe", {});
    expect(
        probe.status(),
        "The app under test is not using the Stripe stub: stop your dev server and let Playwright start one",
    ).toBe(200);
}
