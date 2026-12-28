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
 * Stops the test, before it sends mail or calls Stripe, unless the app uses
 * the stand-ins. A reused dev server may have no such settings, or real ones.
 * Playwright sets the mail and Stripe ones together, and only an app started
 * with them accepts this signature. The app ignores the event itself.
 */
export async function expectStandIns(request: APIRequestContext) {
    const probe = await postWebhook(request, "fixture.probe", {});
    expect(
        probe.status(),
        "The app under test is not using the Stripe and mail stand-ins: stop your dev server and let Playwright start one",
    ).toBe(200);
}
