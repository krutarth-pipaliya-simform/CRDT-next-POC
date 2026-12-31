// A dependency-free stand-in for the Stripe API, for e2e only. It keeps
// customers, checkout sessions, subscriptions and invoices in memory and speaks
// the subset of /v1 the app uses. It never sends webhooks: the specs post signed
// events themselves, so they decide when "Stripe" confirms something.
//
//   /v1/...                      the API (needs the fixture secret key)
//   /pay/<session>               the hosted checkout page, with Pay and Back
//   /portal/<customer>           the hosted billing portal
//   GET  /stub/requests          every API request received, oldest first
//   POST /stub/subscriptions     creates a subscription (JSON: customer, price,
//                                workspaceId), as if it was bought earlier
//   POST /stub/subscriptions/<id>/end   ends it now, as at the period's end
//   POST /stub/subscriptions/<id>/lock  makes Stripe refuse to cancel it
//
//   node e2e/fixtures/stripe-server.mjs    (port via STRIPE_FIXTURE_PORT)

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.STRIPE_FIXTURE_PORT ?? 4104);
const SECRET_KEY = process.env.STRIPE_FIXTURE_KEY ?? "sk_test_fixture";
const BASE_URL = `http://127.0.0.1:${PORT}`;
const MONTH = 30 * 24 * 60 * 60;

const customers = new Map();
const sessions = new Map();
const subscriptions = new Map();
const lockedSubscriptions = new Set();
const invoices = [];
const requests = [];

const now = () => Math.floor(Date.now() / 1000);
const newId = (prefix) => `${prefix}_${randomBytes(8).toString("hex")}`;
const list = (url, data) => ({ object: "list", url, has_more: false, data });

/** The error shape stripe-node turns into a typed error. */
class StripeError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function find(map, id, kind) {
    const found = map.get(id);
    if (!found) {
        throw new StripeError(
            404,
            "resource_missing",
            `No such ${kind}: '${id}'`,
        );
    }
    return found;
}

/** Picks `name[key]=value` pairs out of Stripe's form encoding. */
function nested(params, name) {
    const picked = {};
    for (const [key, value] of Object.entries(params)) {
        if (key.startsWith(`${name}[`) && key.endsWith("]")) {
            picked[key.slice(name.length + 1, -1)] = value;
        }
    }
    return picked;
}

function createSubscription(customer, price, metadata) {
    const subscription = {
        id: newId("sub"),
        object: "subscription",
        status: "active",
        customer,
        created: now(),
        cancel_at: null,
        canceled_at: null,
        ended_at: null,
        cancel_at_period_end: false,
        pending_update: null,
        metadata,
        items: list("/v1/subscription_items", [
            {
                id: newId("si"),
                object: "subscription_item",
                price: { id: price, object: "price" },
                current_period_start: now(),
                current_period_end: now() + MONTH,
            },
        ]),
    };
    subscriptions.set(subscription.id, subscription);
    return subscription;
}

/** One line of a plan switched mid-period: a credit or a charge for the rest. */
const prorationLine = (subscription, amount, period) => ({
    id: newId("il"),
    object: "line_item",
    amount,
    currency: "usd",
    period,
    parent: {
        type: "invoice_item_details",
        invoice_item_details: {
            invoice_item: newId("ii"),
            proration: true,
            proration_details: null,
            subscription,
        },
        subscription_item_details: null,
    },
});

/**
 * As in Stripe, `period_start` and `period_end` say when items were collected
 * for the invoice; the time it charges for is on its lines.
 */
function addInvoice(customer, amount, lines) {
    const created = now();
    const id = newId("in");
    invoices.push({
        id,
        object: "invoice",
        number: `FIX-${String(invoices.length + 1).padStart(4, "0")}`,
        customer,
        created,
        period_start: created,
        period_end: created,
        lines: list(`/v1/invoices/${id}/lines`, lines),
        amount_due: amount,
        amount_paid: amount,
        currency: "usd",
        status: "paid",
        hosted_invoice_url: null,
        invoice_pdf: null,
    });
}

/** Stripe answers "missing" for changes to a subscription that has ended. */
function findLiveSubscription(id) {
    const subscription = find(subscriptions, id, "subscription");
    if (subscription.status !== "canceled") return subscription;
    throw new StripeError(
        404,
        "resource_missing",
        `No such subscription: '${id}'`,
    );
}

function endSubscription(id) {
    const subscription = findLiveSubscription(id);
    subscription.status = "canceled";
    subscription.canceled_at = now();
    subscription.ended_at = now();
    return subscription;
}

/** A customer's entries, newest first; `matches` reads the asked-for status. */
function listFor(path, entries, params, matches = () => true) {
    if (params.customer) find(customers, params.customer, "customer");
    const found = entries.filter(
        (entry) =>
            (!params.customer || entry.customer === params.customer) &&
            matches(entry),
    );
    return list(path, found.reverse());
}

/** Without a status, Stripe leaves out the subscriptions that have ended. */
function matchesStatus(status) {
    if (status === "all") return () => true;
    if (!status) return (entry) => entry.status !== "canceled";
    if (status === "ended") return (entry) => entry.status === "canceled";
    return (entry) => entry.status === status;
}

function updateSubscription(id, params) {
    const subscription = findLiveSubscription(id);
    const [item] = subscription.items.data;

    if (params["items[0][price]"]) {
        if (params["items[0][id]"] !== item.id) {
            throw new StripeError(
                400,
                "resource_missing",
                "No such subscription item",
            );
        }
        item.price.id = params["items[0][price]"];
        if (params.proration_behavior === "always_invoice") {
            const rest = { start: now(), end: item.current_period_end };
            addInvoice(subscription.customer, 3700, [
                prorationLine(id, 4900, rest),
                prorationLine(id, -1200, rest),
            ]);
        }
    }
    if ("cancel_at" in params && "cancel_at_period_end" in params) {
        throw new StripeError(
            400,
            "parameter_invalid",
            "Pass only one of cancel_at and cancel_at_period_end",
        );
    }
    // An empty value clears a date, as one booked in the billing portal.
    if ("cancel_at" in params) {
        subscription.cancel_at = params.cancel_at
            ? Number(params.cancel_at)
            : null;
        subscription.cancel_at_period_end = false;
    }
    if ("cancel_at_period_end" in params) {
        const cancel = params.cancel_at_period_end === "true";
        subscription.cancel_at_period_end = cancel;
        // Stripe fills in the date for a cancellation at the period's end.
        subscription.cancel_at = cancel ? item.current_period_end : null;
    }
    return subscription;
}

function createCheckoutSession(params) {
    find(customers, params.customer, "customer");
    const id = newId("cs");
    const session = {
        id,
        object: "checkout.session",
        mode: params.mode,
        status: "open",
        customer: params.customer,
        subscription: null,
        client_reference_id: params.client_reference_id ?? null,
        metadata: nested(params, "metadata"),
        success_url: params.success_url,
        cancel_url: params.cancel_url,
        url: `${BASE_URL}/pay/${id}`,
    };
    sessions.set(id, {
        session,
        price: params["line_items[0][price]"],
        subscriptionMetadata: nested(params, "subscription_data[metadata]"),
    });
    return session;
}

function handleApi(method, path, params) {
    const [resource, ...rest] = path.slice("/v1/".length).split("/");
    const route = `${method} ${resource}`;
    const [first, second] = rest;

    if (route === "POST customers" && !first) {
        const customer = {
            id: newId("cus"),
            object: "customer",
            name: params.name,
            email: params.email,
            metadata: nested(params, "metadata"),
        };
        customers.set(customer.id, customer);
        return customer;
    }
    if (route === "GET subscriptions") {
        return first
            ? find(subscriptions, first, "subscription")
            : listFor(
                  path,
                  [...subscriptions.values()],
                  params,
                  matchesStatus(params.status),
              );
    }
    if (route === "POST subscriptions" && first) {
        return updateSubscription(first, params);
    }
    if (route === "DELETE subscriptions" && first) {
        if (lockedSubscriptions.has(first)) {
            throw new StripeError(403, "forbidden", "This key may not cancel");
        }
        return endSubscription(first);
    }
    if (resource === "checkout" && first === "sessions") {
        if (method === "GET" && !second) {
            return listFor(
                path,
                [...sessions.values()].map((entry) => entry.session),
                params,
                (entry) => !params.status || entry.status === params.status,
            );
        }
        if (method === "POST" && !second) return createCheckoutSession(params);
        if (method === "POST" && rest[2] === "expire") {
            const { session } = find(sessions, second, "checkout session");
            if (session.status !== "open") {
                throw new StripeError(
                    400,
                    "invalid_request",
                    `Only open sessions can be expired: this one is ${session.status}`,
                );
            }
            session.status = "expired";
            session.url = null;
            return session;
        }
    }
    if (route === "GET invoices" && second === "lines") {
        return invoices.find((invoice) => invoice.id === first).lines;
    }
    if (route === "GET invoices") {
        return listFor(path, [...invoices], params);
    }
    if (route === "GET charges") return listFor(path, [], params);
    if (resource === "billing_portal" && method === "POST") {
        find(customers, params.customer, "customer");
        return {
            id: newId("bps"),
            object: "billing_portal.session",
            url: `${BASE_URL}/portal/${params.customer}`,
        };
    }
    throw new StripeError(
        404,
        "url_invalid",
        `The stub has no ${method} ${path}`,
    );
}

/** The hosted checkout page: paying creates the subscription, as Stripe does. */
function handleCheckoutPage(method, id, response) {
    const entry = find(sessions, id, "checkout session");
    const { session, price, subscriptionMetadata } = entry;

    if (method === "POST" && session.status === "open") {
        const subscription = createSubscription(
            session.customer,
            price,
            subscriptionMetadata,
        );
        session.status = "complete";
        session.subscription = subscription.id;
        response.writeHead(303, { location: session.success_url });
        return response.end();
    }
    const escaped = session.cancel_url.replaceAll("&", "&amp;");
    return sendPage(
        response,
        `<h1>Stub checkout</h1>
         <p>${session.status}: ${price}</p>
         <form method="post"><button>Pay</button></form>
         <a href="${escaped}">Back</a>`,
    );
}

function sendPage(response, body) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>Stripe stub</title>${body}`);
}

function sendJson(response, status, body) {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
}

async function readBody(request) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

function handleStub(method, path, body, response) {
    if (method === "GET" && path === "/stub/requests") {
        return sendJson(response, 200, requests);
    }
    if (method === "POST" && path === "/stub/subscriptions") {
        const { customer, price, workspaceId } = JSON.parse(body);
        customers.set(customer, { id: customer, object: "customer" });
        return sendJson(
            response,
            200,
            createSubscription(customer, price, { workspaceId }),
        );
    }
    const end = /^\/stub\/subscriptions\/([^/]+)\/end$/.exec(path);
    if (method === "POST" && end) {
        return sendJson(response, 200, endSubscription(end[1]));
    }
    const lock = /^\/stub\/subscriptions\/([^/]+)\/lock$/.exec(path);
    if (method === "POST" && lock) {
        lockedSubscriptions.add(lock[1]);
        return sendJson(response, 200, {});
    }
    throw new StripeError(404, "url_invalid", `No ${method} ${path}`);
}

async function handle(request, response) {
    const url = new URL(request.url ?? "/", BASE_URL);
    const path = url.pathname;
    const method = request.method ?? "GET";
    const body = await readBody(request);

    if (path.startsWith("/stub/")) {
        return handleStub(method, path, body, response);
    }
    if (path.startsWith("/pay/")) {
        return handleCheckoutPage(method, path.slice("/pay/".length), response);
    }
    if (path.startsWith("/portal/")) {
        return sendPage(response, "<h1>Stub billing portal</h1>");
    }

    // GET and DELETE may carry their parameters in the address.
    const params = Object.fromEntries([
        ...url.searchParams,
        ...new URLSearchParams(body),
    ]);
    requests.push({ method, path, params });
    if (request.headers.authorization !== `Bearer ${SECRET_KEY}`) {
        throw new StripeError(401, "api_key_invalid", "Invalid API key");
    }
    return sendJson(response, 200, handleApi(method, path, params));
}

const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
        const status = error instanceof StripeError ? error.status : 500;
        sendJson(response, status, {
            error: {
                type: status === 500 ? "api_error" : "invalid_request_error",
                code: error.code,
                message: error.message,
            },
        });
    });
});

// Loopback only: this must never look like a payment service to the network.
server.listen(PORT, "127.0.0.1", () => {
    console.log(`Stripe stub listening on ${BASE_URL}`);
});
