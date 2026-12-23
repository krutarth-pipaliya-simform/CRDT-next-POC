import { NextRequest } from "next/server";

import { proxy } from "./proxy";

// `auth(handler)` hands the request on with the session the test put on it.
jest.mock("@/features/auth/lib/auth", () => ({
    auth: (handler: unknown) => handler,
}));

type Handler = (request: NextRequest) => Response | undefined;

function isHandler(value: unknown): value is Handler {
    return typeof value === "function";
}

function redirectOf(path: string, isSignedIn: boolean, init?: RequestInit) {
    if (!isHandler(proxy)) throw new Error("proxy is not a function");
    const request = new NextRequest(`http://app.test${path}`, {
        method: init?.method,
        headers: init?.headers,
    });
    const response = proxy(
        Object.assign(request, {
            auth: isSignedIn ? { user: { id: "u1" } } : null,
        }),
    );
    return response?.headers.get("location") ?? null;
}

const ACTION = { method: "POST", headers: { "next-action": "a1" } };

it.each([
    ["/login", true],
    ["/register", true],
    ["/w1/tasks", false],
])(
    "never answers a Server Action from %s with a redirect",
    (path, signedIn) => {
        expect(redirectOf(path, signedIn, ACTION)).toBeNull();
    },
);

it("still sends a signed-in visitor away from the sign-in page", () => {
    expect(redirectOf("/login", true)).toBe("http://app.test/dashboard");
});
