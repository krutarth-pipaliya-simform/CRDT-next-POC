import { NextRequest } from "next/server";

import { config, proxy } from "./proxy";

// `auth(handler)` hands the request on with the session the test put on it.
jest.mock("@/features/auth/lib/auth", () => ({
    auth: (handler: unknown) => handler,
}));

type Handler = (request: NextRequest) => Response | undefined;

function isHandler(value: unknown): value is Handler {
    return typeof value === "function";
}

function visit(path: string, sessionId?: string, init?: { action: string }) {
    if (!isHandler(proxy)) throw new Error("proxy is not a function");
    const request = Object.assign(
        new NextRequest(
            `http://app.test${path}`,
            init && {
                method: "POST",
                headers: { "next-action": init.action },
            },
        ),
        { auth: sessionId ? { user: { id: "u1" }, sessionId } : null },
    );
    return proxy(request);
}

const HEADER = "x-converge-session";

describe("the session header the service worker reads", () => {
    it("names the sign-in on private pages", () => {
        expect(visit("/dashboard", "s1")?.headers.get(HEADER)).toBe("s1");
    });

    it("says nobody is signed in on the sign-in pages", () => {
        expect(visit("/login")?.headers.get(HEADER)).toBe("none");
    });

    it("is left off public pages, which are the same for everyone", () => {
        expect(visit("/blog", "s1")).toBeUndefined();
        expect(visit("/offline")).toBeUndefined();
    });

    it("does not change the redirect for signed-out visitors", () => {
        expect(visit("/w1/tasks")?.headers.get("location")).toBe(
            "http://app.test/login?callbackUrl=%2Fw1%2Ftasks",
        );
    });
});

const location = (path: string, sessionId?: string) =>
    visit(path, sessionId)?.headers.get("location");

describe("return paths", () => {
    it.each(["/login", "/register"])(
        "sends a signed-in visitor of %s on to the return path",
        (page) => {
            expect(location(`${page}?callbackUrl=%2Finvite%2Fabc`, "s1")).toBe(
                "http://app.test/invite/abc",
            );
        },
    );

    it.each(["", "?callbackUrl=%2F%2Fevil.example", "?callbackUrl=%2F%5Cevil"])(
        "sends them to the dashboard for /login%s",
        (query) => {
            expect(location(`/login${query}`, "s1")).toBe(
                "http://app.test/dashboard",
            );
        },
    );

    it("lets /continue decide about an address in a workspace", () => {
        const board = "%2Fcmabcdefghij0123456789xyz%2Ftasks";
        expect(location(`/login?callbackUrl=${board}`, "s1")).toBe(
            `http://app.test/continue?callbackUrl=${board}`,
        );
    });

    it("remembers where a signed-out visitor was going", () => {
        expect(location("/invite/abc")).toBe(
            "http://app.test/login?callbackUrl=%2Finvite%2Fabc",
        );
    });
});

describe("matcher", () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);

    it.each([
        "/sw.js",
        "/sw-push.js",
        "/manifest.webmanifest",
        "/icons/icon-192.png",
        "/api/sync/tasks",
        "/api/push/subscription",
    ])("lets %s through without signing in", (path) => {
        expect(matcher.test(path)).toBe(false);
    });

    it.each(["/dashboard", "/w1/tasks", "/sw.js/x", "/swordfish"])(
        "still guards %s",
        (path) => {
            expect(matcher.test(path)).toBe(true);
        },
    );
});

describe("Server Actions", () => {
    it.each([
        ["/login", "s1"],
        ["/register", "s1"],
        ["/w1/tasks", undefined],
    ])("never answers one from %s with a redirect", (path, sessionId) => {
        const response = visit(path, sessionId, { action: "a1" });
        expect(response?.headers.get("location") ?? null).toBeNull();
    });
});
