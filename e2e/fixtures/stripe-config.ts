import "./load-env";

/**
 * Stripe settings for the e2e run. `playwright.config.ts` gives them to the app
 * and to the stub (`stripe-server.mjs`), so they replace whatever `.env` holds
 * and no test can reach the real Stripe. All values are made up.
 */
const STRIPE_PORT = process.env.E2E_STRIPE_PORT ?? "4104";

export const STRIPE_STUB_PORT = Number(STRIPE_PORT);
export const STRIPE_STUB_URL = `http://127.0.0.1:${STRIPE_PORT}`;

export const STRIPE_ENV = {
    STRIPE_API_BASE_URL: STRIPE_STUB_URL,
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_PRO_PRICE_ID: "price_fixture_pro",
    STRIPE_ENTERPRISE_PRICE_ID: "price_fixture_enterprise",
};
