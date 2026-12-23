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

function visit(path: string, sessionId?: string) {
    if (!isHandler(proxy)) throw new Error("proxy is not a function");
    const request = Object.assign(new NextRequest(`http://app.test${path}`), {
        auth: sessionId ? { user: { id: "u1" }, sessionId } : null,
    });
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
