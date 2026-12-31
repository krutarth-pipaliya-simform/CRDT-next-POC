const original = { ...process.env };

async function loadEnv() {
    jest.resetModules();
    return (await import("@/lib/env")).env;
}

afterEach(() => {
    process.env = { ...original };
});

describe("env", () => {
    it("parses the required variables and leaves integrations optional", async () => {
        const env = await loadEnv();
        expect(env.DATABASE_URL).toBe(original.DATABASE_URL);
        expect(env.AUTH_SECRET).toBe("test-secret");
        expect(env.STRIPE_SECRET_KEY).toBeUndefined();
        expect(env.CMS_API_URL).toBeUndefined();
    });

    it("fails fast on a missing or malformed required variable", async () => {
        delete process.env.AUTH_SECRET;
        await expect(loadEnv()).rejects.toThrow();

        process.env.AUTH_SECRET = "x";
        process.env.DATABASE_URL = "not a url";
        await expect(loadEnv()).rejects.toThrow();
    });

    it("accepts prisma:// (Accelerate) as well as postgres:// URLs", async () => {
        process.env.DATABASE_URL = "prisma://accelerate.example/?api_key=k";
        const env = await loadEnv();
        expect(env.DATABASE_URL).toMatch(/^prisma:/);
    });

    it("treats blank Sentry variables as unset, not invalid", async () => {
        process.env.SENTRY_DSN = "";
        process.env.SENTRY_ORG = "";
        const env = await loadEnv();
        expect(env.SENTRY_DSN).toBeUndefined();
        expect(env.SENTRY_ORG).toBeUndefined();
    });

    it("treats blank integration settings as unset, not invalid", async () => {
        const names = [
            "APP_URL",
            "STRIPE_SECRET_KEY",
            "STRIPE_WEBHOOK_SECRET",
            "STRIPE_PRO_PRICE_ID",
            "STRIPE_ENTERPRISE_PRICE_ID",
            "CMS_API_URL",
            "CMS_API_TOKEN",
            "CMS_REVALIDATE_SECRET",
        ] as const;
        for (const name of names) process.env[name] = "";
        const env = await loadEnv();
        for (const name of names) expect(env[name]).toBeUndefined();
    });

    it.each(["http://127.0.0.1:4104", "http://localhost:4104/"])(
        "accepts %s for the Stripe stand-in",
        async (url) => {
            process.env.STRIPE_API_BASE_URL = url;
            expect((await loadEnv()).STRIPE_API_BASE_URL).toBe(url);
        },
    );

    it.each([
        "https://api.stripe.com",
        "http://stripe.example",
        "http://127.0.0.1.example:4104",
        "http://localhost@stripe.example",
        "http://user:pass@localhost:4104",
        "http://localhost:4104/v1",
        "not a url",
    ])("refuses %s for the Stripe stand-in", async (url) => {
        process.env.STRIPE_API_BASE_URL = url;
        await expect(loadEnv()).rejects.toThrow(/STRIPE_API_BASE_URL/);
    });

    it("rejects a malformed optional URL", async () => {
        process.env.CMS_API_URL = "nope";
        await expect(loadEnv()).rejects.toThrow();
    });
});
