import { isSameOriginRequest } from "./same-origin";

function request(headers: Record<string, string>): Request {
    const built = new Request("http://internal:3000/api/sync/tasks", {
        method: "POST",
    });
    // `Request` drops forbidden header names such as Origin.
    Object.defineProperty(built, "headers", { value: new Headers(headers) });
    return built;
}

afterEach(() => {
    delete process.env.APP_URL;
});

it("accepts the app's own origin", () => {
    expect(
        isSameOriginRequest(
            request({
                origin: "http://localhost:3000",
                host: "localhost:3000",
                "sec-fetch-site": "same-origin",
            }),
        ),
    ).toBe(true);
});

it("compares with the forwarded host behind a proxy", () => {
    const headers = {
        origin: "https://app.test",
        host: "internal:3000",
        "x-forwarded-host": "app.test, inner.test",
    };
    expect(isSameOriginRequest(request(headers))).toBe(true);
    expect(
        isSameOriginRequest(
            request({ ...headers, origin: "https://internal:3000" }),
        ),
    ).toBe(false);
});

it("accepts the configured APP_URL whatever the host header says", () => {
    process.env.APP_URL = "https://app.test/";
    expect(
        isSameOriginRequest(
            request({ origin: "https://app.test", host: "internal:3000" }),
        ),
    ).toBe(true);
});

it.each([
    ["no origin", { host: "app.test" }],
    ["an opaque origin", { origin: "null", host: "app.test" }],
    ["another site", { origin: "https://evil.test", host: "app.test" }],
    ["another port", { origin: "https://app.test:8443", host: "app.test" }],
    [
        "a cross-site fetch",
        {
            origin: "https://app.test",
            host: "app.test",
            "sec-fetch-site": "cross-site",
        },
    ],
])("refuses %s", (_name, headers) => {
    expect(isSameOriginRequest(request(headers))).toBe(false);
});
