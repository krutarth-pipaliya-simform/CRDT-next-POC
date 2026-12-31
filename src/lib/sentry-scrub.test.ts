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

    it("removes the store and the file from a private Blob address", () => {
        const host = "ab12cd.private.blob.vercel-storage.com";
        const clean = "[store].private.blob.vercel-storage.com";
        expect(
            scrubSentryData({
                "url.full": { value: `https://${host}/chat/w1/a.png` },
                "server.address": { value: host },
                name: `GET https://${host}/chat/w1/a.png?cache=0 failed`,
            }),
        ).toEqual({
            "url.full": { value: `https://${clean}` },
            "server.address": { value: clean },
            name: `GET https://${clean} failed`,
        });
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

    it("finds them however many times the URL was encoded", () => {
        const secret = "S3CRETs3cret";
        let invite = `/invite/${secret}?a=1`;
        let query = `/reset-password?token=${secret}&next=1`;
        let email = `jane@corp.io`;
        for (let depth = 1; depth <= 6; depth++) {
            invite = encodeURIComponent(invite);
            query = encodeURIComponent(query);
            email = encodeURIComponent(email);
            expect(scrubText(`/login?to=${invite}&x=1`)).toBe(
                `/login?to=${invite.replace(secret, "[token]")}&x=1`,
            );
            expect(scrubText(`/login?to=${query}&x=1`)).toBe(
                `/login?to=${query.replace(secret, "[Filtered]")}&x=1`,
            );
            expect(scrubText(`/search?q=${email}`)).toBe("/search?q=[email]");
        }
        expect(scrubText("%252Finvite%252FSECRET")).toBe(
            "%252Finvite%252F[token]",
        );
        expect(scrubText("/invite/%61bc")).toBe("/invite/[token]");
    });

    it("filters sensitive fields of JSON, whole or inside other text", () => {
        const secret = "S3CRETs3cret";
        const json = JSON.stringify({ token: secret, page: 2, name: "Ada" });
        const clean = json.replace(secret, "[Filtered]");

        expect(scrubText(json)).toBe(clean);
        expect(scrubText(`Bad body: ${json}.`)).toBe(`Bad body: ${clean}.`);
        for (let text = json, depth = 0; depth < 4; depth++) {
            text = JSON.stringify({ body: text });
            expect(scrubText(text)).toBe(text.replace(secret, "[Filtered]"));
            expect(scrubText(`Bad: ${text}`)).toBe(
                `Bad: ${text.replace(secret, "[Filtered]")}`,
            );
        }
        for (let text = json, depth = 0; depth < 4; depth++) {
            text = encodeURIComponent(text);
            expect(scrubText(`/x?state=${text}`)).not.toContain(secret);
            expect(scrubText(`/x?state=${text}`)).toContain("Ada");
        }
        // As Prisma prints the arguments of a failed query, and cut short.
        expect(scrubText(`where: { token: "${secret}" }`)).toBe(
            'where: { token: "[Filtered]" }',
        );
        expect(scrubText(`{"access_token": "${secret}`)).toBe(
            '{"access_token": "[Filtered]',
        );
        // A quote inside the value does not end it.
        expect(
            scrubText(`x ${JSON.stringify({ password: 'ab"S3CRET' })}`),
        ).toBe('x {"password":"[Filtered]"}');
        expect(
            scrubText('{"token":{"value":"S3CRET"},"tokens":["S3CRET"]}'),
        ).not.toContain("S3CRET");
    });

    it("filters numbers and lists in JSON that is part of other text", () => {
        expect(scrubText('x {"token":123,"page":2}')).toBe(
            'x {"token":[Filtered],"page":2}',
        );
        const lists = 'x {"tokens":["S3CRET","S3CRET"],"page":2}';
        const clean = 'x {"tokens":[Filtered],"page":2}';
        expect(scrubText(lists)).toBe(clean);
        // Events are scrubbed in `beforeSend` and again in the envelope.
        expect(scrubText(clean)).toBe(clean);
        expect(scrubText(encodeURIComponent(lists))).not.toContain("S3CRET");
        expect(scrubText(JSON.stringify({ tokens: ["S3CRET"] }))).toBe(
            '{"tokens":["[Filtered]"]}',
        );
        const count = 'usage {"input_tokens":512}';
        expect(scrubText(count)).toBe(count);
    });

    it("filters URL fragments and bearer tokens", () => {
        expect(scrubText("/callback#access_token=S3CRET&x=1")).toBe(
            "/callback#access_token=[Filtered]&x=1",
        );
        expect(scrubText("curl -H 'Authorization: Bearer ab1.c-d_e2'")).toBe(
            "curl -H 'Authorization: Bearer [Filtered]'",
        );
        const plain = "Bearer authentication is required";
        expect(scrubText(plain)).toBe(plain);
    });

    it("keeps what a parser says it found, and error codes in a query", () => {
        for (const text of [
            "Unexpected token: 'export'",
            "SyntaxError: Unexpected token: ')'",
            "/login?error=x&code=404",
            "/error?code=P2002&x=1",
        ]) {
            expect(scrubText(text)).toBe(text);
        }
        expect(scrubText("Unexpected token: 'eyJ0eXAi'")).toBe(
            "Unexpected token: '[Filtered]'",
        );
    });

    it("keeps JSON as it was written when there is nothing to filter", () => {
        const json = '{ "id": 12345678901234567890, "code": "P2002" }';
        expect(scrubText(json)).toBe(json);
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
        for (const part of [
            "%",
            "%25",
            "25",
            "\\",
            '\\"',
            "token",
            'token":',
            'token":"',
            'token\\":\\"',
            "?token=%25",
            "/invite/%",
            "code:",
            "[",
            '{"a":',
            " ",
            "_A",
            '"token":[',
            '"token":1',
            "Bearer ",
            "Bearer a",
            "unexpected ",
            "#token=",
        ]) {
            const long = part.repeat(100_000 / part.length);
            for (const text of [long, `%${long}`, `code:"${long}`]) {
                scrubText(text);
                scrubSentryData({ code: text });
            }
        }
        // Took over 10 s when the pattern had no length limits.
        expect(performance.now() - start).toBeLessThan(3000);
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

    it("filters what is under a sensitive key", () => {
        const secret = "S3CRETs3cret";
        const event = {
            token: secret,
            resetToken: secret,
            "http.request.header.x_api_key": secret,
            password: 12345678,
            invite_code: secret,
            code: "4/0AbCdEf123456",
            tokens: [secret, { a: secret }],
            cookies: { session: secret },
            tokenHash: secret,
            secretKey: secret,
            access_key: secret,
            pwd: secret,
            otp: 123456,
            sessionId: secret,
            apiKeys: { value: [secret, secret], type: "array" },
            jwt: { value: 12, type: "integer" },
            secret: { value: secret, type: "string" },
            nested: [{ code: "9f2c4e1ab03d77aa51c0" }],
        };
        expect(scrubSentryData(event)).toEqual({
            token: "[Filtered]",
            resetToken: "[Filtered]",
            "http.request.header.x_api_key": "[Filtered]",
            password: "[Filtered]",
            invite_code: "[Filtered]",
            code: "[Filtered]",
            tokens: ["[Filtered]", { a: "[Filtered]" }],
            cookies: { session: "[Filtered]" },
            tokenHash: "[Filtered]",
            secretKey: "[Filtered]",
            access_key: "[Filtered]",
            pwd: "[Filtered]",
            otp: "[Filtered]",
            sessionId: "[Filtered]",
            apiKeys: { value: ["[Filtered]", "[Filtered]"], type: "array" },
            jwt: { value: "[Filtered]", type: "string" },
            // The shape of a span attribute, which must stay valid.
            secret: { value: "[Filtered]", type: "string" },
            nested: [{ code: "[Filtered]" }],
        });
    });

    it.each([
        404,
        "404",
        "1006",
        "P2002",
        "23505",
        "42P01",
        "ECONNREFUSED",
        "E2BIG",
        "ERR_HTTP2_STREAM_ERROR",
        "resource_missing",
        "auth/invalid-credential",
        "NoSuchKey",
    ])("keeps the error code %p", (code) => {
        const event = { code, data: { code: { value: code, type: "string" } } };
        expect(scrubSentryData(event)).toEqual(event);
        const text = `failed: ${JSON.stringify(event)}`;
        expect(scrubText(text)).toBe(text);
        expect(scrubText(JSON.stringify(event))).toBe(JSON.stringify(event));
    });

    it("keeps values whose keys only look similar", () => {
        const event = {
            statusCode: 500,
            "http.response.status_code": 502,
            errorCode: "x1y2z3",
            countryCode: "GB-1",
            "code.function.name": "render2",
            "gen_ai.usage.input_tokens": 512,
            hasPassword: true,
            token: null,
            tokenizer: "v2",
            message:
                "Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON",
        };
        expect(scrubSentryData(event)).toEqual(event);
    });

    it("drops values nested deeper than it walks", () => {
        let deep: Record<string, unknown> = { leaf: "/invite/abc" };
        for (let i = 0; i < 20; i++) deep = { next: deep };

        expect(JSON.stringify(scrubSentryData(deep))).not.toContain("abc");

        // JSON at every depth, and an endless span attribute.
        let value: unknown = '{"token":"S3CRET"}';
        for (let i = 0; i < 20; i++) {
            expect(JSON.stringify(scrubSentryData(value))).not.toContain(
                "S3CRET",
            );
            value = [value];
        }
        let nested: unknown = { token: "S3CRET" };
        for (let i = 0; i < 20; i++) {
            expect(JSON.stringify(scrubSentryData(nested))).not.toContain(
                "S3CRET",
            );
            nested = [nested];
        }
        let attribute: unknown = "S3CRET";
        for (let i = 0; i < 20_000; i++) {
            attribute = { value: attribute, type: "string" };
        }
        expect(
            JSON.stringify(scrubSentryData({ token: attribute })),
        ).not.toContain("S3CRET");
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

    it("have sensitive fields filtered, and keep the rest", async () => {
        const events = (secret: string) => [
            { type: 5, data: { token: secret, tokens: [secret], code: 404 } },
            { type: 3, data: { text: `{"token":"${secret}"}`, code: "KeyA" } },
        ];
        await sendRecording(`{}\n${JSON.stringify(events("S3CRET"))}`);
        const sent = send.mock.calls[0]?.[0][1][0][1];
        expect(JSON.parse(sent.split("\n")[1])).toEqual(events("[Filtered]"));
    });

    it("are dropped when they cannot be scrubbed", async () => {
        const large = `{}\n["${"a".repeat(4_000_000)}"]`;
        for (const recording of [new Uint8Array(3), "{}\nnot JSON", large]) {
            await expect(sendRecording(recording)).resolves.toEqual({});
        }
        expect(send).not.toHaveBeenCalled();
    });
});
