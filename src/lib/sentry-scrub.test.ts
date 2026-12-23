import {
    SENTRY_SCRUB_HOOKS,
    scrubSentryData,
    scrubText,
    sentryScrubIntegration,
} from "@/lib/sentry-scrub";

describe("scrubText", () => {
    it("replaces the token in an invite path", () => {
        expect(scrubText("https://app.example.com/invite/abc123?x=1")).toBe(
            "https://app.example.com/invite/[token]?x=1",
        );
        expect(scrubText("/invite/abc123")).toBe("/invite/[token]");
        expect(scrubText("/login?callbackUrl=%2Finvite%2Fabc123&x=1")).toBe(
            "/login?callbackUrl=%2Finvite%2F[token]&x=1",
        );
    });

    it("filters token and code query values, keeping other parameters", () => {
        expect(scrubText("/verify-email?token=s3cr3t&next=/a")).toBe(
            "/verify-email?token=[Filtered]&next=/a",
        );
        expect(scrubText("/reset-password?foo=1&token=zzz")).toBe(
            "/reset-password?foo=1&token=[Filtered]",
        );
        expect(scrubText("/api/auth/callback/github?code=abc&state=s")).toBe(
            "/api/auth/callback/github?code=[Filtered]&state=s",
        );
    });

    it("also finds them percent-encoded, and in a query without its ?", () => {
        expect(scrubText("/login?callbackUrl=%2Finvite%2Fabc123&x=1")).toBe(
            "/login?callbackUrl=%2Finvite%2F[token]&x=1",
        );
        expect(
            scrubText("/login?callbackUrl=%2Freset%3Ftoken%3Da%2Bb%26next%3D1"),
        ).toBe("/login?callbackUrl=%2Freset%3Ftoken%3D[Filtered]%26next%3D1");
        expect(scrubText("token=abc&next=/a")).toBe("token=[Filtered]&next=/a");
        expect(scrubText("/search?q=jane%40corp.io")).toBe("/search?q=[email]");
    });

    it.each([
        ["https://fcm.googleapis.com", "/fcm/send/abc:DEF"],
        ["https://updates.push.services.mozilla.com", "/wpush/v2/abc"],
        ["https://web.push.apple.com", "/abc"],
        ["https://wns2-by3p.notify.windows.com", "/w/?token=a%2fb&x=1"],
    ])("removes the secret part of a push endpoint on %s", (host, path) => {
        expect(scrubText(`POST ${host}${path} failed`)).toBe(
            `POST ${host}/[endpoint] failed`,
        );
    });

    it("scrubs push endpoints in an HTTP breadcrumb", () => {
        const breadcrumb = {
            category: "http",
            data: { url: "https://fcm.googleapis.com/fcm/send/abc" },
        };
        expect(
            JSON.stringify(SENTRY_SCRUB_HOOKS.beforeBreadcrumb(breadcrumb)),
        ).not.toContain("abc");
    });

    it("replaces email addresses", () => {
        expect(
            scrubText(
                "550 5.1.1 <jane.doe@corp.io>: Recipient address rejected",
            ),
        ).toBe("550 5.1.1 <[email]>: Recipient address rejected");
    });

    it("stays fast on a very long word, as in a made-up URL", () => {
        const word = "a".repeat(100_000);
        const start = performance.now();
        expect(scrubText(`/${word}`)).toBe(`/${word}`);
        expect(scrubText(`x@${word}`)).toBe(`x@${word}`);
        // Took over 10 s when the pattern had no length limits.
        expect(performance.now() - start).toBeLessThan(1000);
    });

    it("leaves package paths and plain text alone", () => {
        const path = "/app/node_modules/@sentry/core/build/index.js";
        expect(scrubText(path)).toBe(path);
        expect(scrubText("plain text")).toBe("plain text");
    });
});

describe("scrubSentryData", () => {
    it("scrubs every string in a nested event without changing the original", () => {
        const event = {
            request: { url: "https://app.example.com/invite/abc123" },
            transaction: "/invite/abc123",
            breadcrumbs: [
                { data: { from: "/verify-email?token=s3cr3t", to: "/" } },
            ],
            spans: [{ data: { "url.full": "/x?code=abc" } }],
            timestamp: 12,
            when: new Date(0),
        };

        const scrubbed = scrubSentryData(event);

        expect(scrubbed).toEqual({
            request: { url: "https://app.example.com/invite/[token]" },
            transaction: "/invite/[token]",
            breadcrumbs: [
                { data: { from: "/verify-email?token=[Filtered]", to: "/" } },
            ],
            spans: [{ data: { "url.full": "/x?code=[Filtered]" } }],
            timestamp: 12,
            when: event.when,
        });
        expect(event.request.url).toBe("https://app.example.com/invite/abc123");
    });

    it("drops values nested deeper than it walks", () => {
        let deep: Record<string, unknown> = { leaf: "/invite/abc" };
        for (let i = 0; i < 20; i++) deep = { next: deep };

        expect(JSON.stringify(scrubSentryData(deep))).not.toContain("abc");
    });

    it("is the hook for events and breadcrumbs", () => {
        expect(SENTRY_SCRUB_HOOKS).toEqual({
            beforeSend: scrubSentryData,
            beforeBreadcrumb: scrubSentryData,
        });
    });
});

describe("session replays", () => {
    const send = jest.fn().mockResolvedValue({ statusCode: 200 });
    const sendRecording = (recording: unknown) => {
        const transport = { send };
        type Client = Parameters<
            NonNullable<(typeof sentryScrubIntegration)["setup"]>
        >[0];
        sentryScrubIntegration.setup?.({
            getTransport: () => transport,
            on: jest.fn(),
        } as unknown as Client);
        return transport.send([
            {},
            [[{ type: "replay_recording" }, recording]],
        ]);
    };

    beforeEach(() => {
        send.mockClear();
        jest.spyOn(console, "error").mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it("are dropped when they cannot be scrubbed", async () => {
        const large = `{}\n["${"a".repeat(4_000_000)}"]`;
        for (const recording of [new Uint8Array(3), "{}\nnot JSON", large]) {
            await expect(sendRecording(recording)).resolves.toEqual({});
        }
        expect(send).not.toHaveBeenCalled();
    });
});
