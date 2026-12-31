import { headers } from "next/headers";

import { getAppUrl } from "@/lib/url";

jest.mock("next/headers", () => ({ headers: jest.fn() }));

const mockHeaders = jest.mocked(headers);

function withHeaders(values: Record<string, string>) {
    mockHeaders.mockResolvedValue(new Headers(values));
}

describe("getAppUrl", () => {
    afterEach(() => {
        delete process.env.APP_URL;
        delete process.env.VERCEL_URL;
    });

    it("prefers APP_URL and strips trailing slashes", async () => {
        process.env.APP_URL = "https://app.example.com//";
        withHeaders({ host: "evil.example" });

        await expect(getAppUrl()).resolves.toBe("https://app.example.com");
        expect(mockHeaders).not.toHaveBeenCalled();
    });

    it("uses http for local hosts", async () => {
        withHeaders({ host: "localhost:3000" });
        await expect(getAppUrl()).resolves.toBe("http://localhost:3000");

        withHeaders({ host: "192.168.1.5:3000" });
        await expect(getAppUrl()).resolves.toBe("http://192.168.1.5:3000");
    });

    it("uses https for public hosts", async () => {
        withHeaders({ host: "example.com" });
        await expect(getAppUrl()).resolves.toBe("https://example.com");
    });

    it("honours x-forwarded-proto", async () => {
        withHeaders({ host: "localhost:3000", "x-forwarded-proto": "https" });
        await expect(getAppUrl()).resolves.toBe("https://localhost:3000");
    });

    it("defaults to localhost:3000 without a host header", async () => {
        withHeaders({});
        await expect(getAppUrl()).resolves.toBe("http://localhost:3000");
    });

    describe("in production", () => {
        let restoreEnv: () => void;

        beforeEach(() => {
            restoreEnv = jest.replaceProperty(process, "env", {
                ...process.env,
                NODE_ENV: "production",
            }).restore;
        });

        afterEach(() => restoreEnv());

        it("uses VERCEL_URL when APP_URL is unset", async () => {
            process.env.VERCEL_URL = "crdt-abc.vercel.app";
            withHeaders({ host: "evil.example" });

            await expect(getAppUrl()).resolves.toBe(
                "https://crdt-abc.vercel.app",
            );
            expect(mockHeaders).not.toHaveBeenCalled();
        });

        it("prefers APP_URL over VERCEL_URL", async () => {
            process.env.APP_URL = "https://app.example.com/";
            process.env.VERCEL_URL = "crdt-abc.vercel.app";

            await expect(getAppUrl()).resolves.toBe("https://app.example.com");
        });

        it("refuses to build a link from the Host header", async () => {
            withHeaders({ host: "evil.example" });

            await expect(getAppUrl()).rejects.toThrow("APP_URL must be set");
            expect(mockHeaders).not.toHaveBeenCalled();
        });
    });
});
