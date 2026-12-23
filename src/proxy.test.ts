import { proxy } from "@/proxy";

jest.mock("@/features/auth/lib/auth", () => ({
    auth: (handler: unknown) => handler,
}));

function open(path: string, signedIn: boolean): string | null {
    const run = proxy as unknown as (req: unknown) => Response | undefined;
    const response = run({
        nextUrl: new URL(path, "https://app.test"),
        auth: signedIn ? { user: { id: "u1" } } : null,
        method: "GET",
        headers: new Headers(),
    });
    return response?.headers.get("location") ?? null;
}

describe("proxy", () => {
    it.each(["/login", "/register"])(
        "sends a signed-in visitor of %s on to the return path",
        (page) => {
            expect(open(`${page}?callbackUrl=%2Finvite%2Fabc`, true)).toBe(
                "https://app.test/invite/abc",
            );
        },
    );

    it.each(["", "?callbackUrl=%2F%2Fevil.example", "?callbackUrl=%2F%5Cevil"])(
        "sends them to the dashboard for /login%s",
        (query) => {
            expect(open(`/login${query}`, true)).toBe(
                "https://app.test/dashboard",
            );
        },
    );

    it("remembers where a signed-out visitor was going", () => {
        expect(open("/invite/abc", false)).toBe(
            "https://app.test/login?callbackUrl=%2Finvite%2Fabc",
        );
    });
});
