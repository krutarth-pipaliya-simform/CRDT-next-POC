import { createSentryTunnelRoute } from "@sentry/nextjs/tunnel";

const forward = jest.fn(async (request: Request) => {
    void request;
    return new Response();
});
jest.mock("@sentry/nextjs/tunnel", () => ({
    createSentryTunnelRoute: jest.fn(() => ({ POST: forward })),
}));

const DSN = "https://key@o1.ingest.sentry.io/1";
const TOKEN = "a".repeat(64);

/**
 * Like the request Next.js hands over in production, which is a Proxy. Node 24
 * keeps a request's state in private fields, which a Proxy does not have; Node
 * 22 reads it through symbols, so refusing those fails the same way on both.
 */
function wrapped(request: Request): Request {
    return new Proxy(request, {
        get(target, key) {
            if (typeof key === "symbol") {
                throw new TypeError("Cannot read private member #state");
            }
            const value = Reflect.get(target, key, target);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}

async function post(headers: Record<string, string>) {
    let route!: typeof import("./route");
    await jest.isolateModulesAsync(async () => {
        route = await import("./route");
    });
    await route.POST(
        wrapped(
            new Request("http://app.test/monitoring", {
                method: "POST",
                body: "envelope",
                headers,
            }),
        ),
    );
    return forward.mock.calls[0][0];
}

beforeEach(() => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    process.env.SENTRY_DSN = " ";
});
afterEach(() => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    delete process.env.SENTRY_DSN;
});

it("forwards the report without the secret in the page's address", async () => {
    const sent = await post({
        referer: `http://app.test/reset-password?token=${TOKEN}`,
    });
    expect(sent.headers.get("referer")).not.toContain(TOKEN);
    expect(await sent.text()).toBe("envelope");
});

it("forwards a report that names no page, only for this app's project", async () => {
    const sent = await post({});
    expect(sent.headers.get("referer")).toBeNull();
    expect(createSentryTunnelRoute).toHaveBeenCalledWith({
        allowedDsns: [DSN],
    });
});
