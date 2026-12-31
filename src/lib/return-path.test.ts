import {
    afterSignInPath,
    safeReturnPath,
    withReturnPath,
    workspaceIdOf,
} from "@/lib/return-path";

describe("safeReturnPath", () => {
    it.each([
        "/dashboard",
        "/invite/abc123",
        "/dashboard?tab=public&page=2",
        "/w1/documents/d1#comments",
        "/search?q=https%3A%2F%2Fexample.com",
    ])("keeps %s", (path) => {
        expect(safeReturnPath(path)).toBe(path);
    });

    it.each([
        "//evil.example",
        "///evil.example",
        "/\\evil.example",
        "\\\\evil.example",
        "/\t/evil.example",
        "/\n/evil.example",
        " //evil.example",
        "/.//evil.example",
        "/a/..//evil.example",
        "/%2f%2fevil.example",
        "/%2Fevil.example",
        "/%5cevil.example",
        "/%2e//evil.example",
        "%2F%2Fevil.example",
        "https://evil.example",
        "javascript:alert(1)",
        "dashboard",
        "",
        `/${"a".repeat(2048)}`,
        null,
        undefined,
        ["/dashboard"],
    ])("refuses %p", (value) => {
        expect(safeReturnPath(value)).toBeNull();
    });
});

describe("withReturnPath", () => {
    it("adds a valid path, encoded", () => {
        expect(withReturnPath("/register", "/invite/a?b=1&c=2")).toBe(
            "/register?callbackUrl=%2Finvite%2Fa%3Fb%3D1%26c%3D2",
        );
        expect(withReturnPath("/verify-email?token=t", "/invite/a")).toBe(
            "/verify-email?token=t&callbackUrl=%2Finvite%2Fa",
        );
    });

    it("leaves the address alone without one", () => {
        expect(withReturnPath("/login", null)).toBe("/login");
        expect(withReturnPath("/login", "//evil.example")).toBe("/login");
    });
});

describe("afterSignInPath", () => {
    const board = "/cmabcdefghij0123456789xyz/tasks?q=1";

    it("sends an address in a workspace through the access check", () => {
        expect(workspaceIdOf(board)).toBe("cmabcdefghij0123456789xyz");
        expect(afterSignInPath(board)).toBe(
            `/continue?callbackUrl=${encodeURIComponent(board)}`,
        );
    });

    it.each(["/invite/abc", "/profile", "/", "/continue?callbackUrl=%2Fa"])(
        "goes straight to %s",
        (path) => {
            expect(afterSignInPath(path)).toBe(path);
        },
    );

    it.each(["//evil.example", "https://evil.example", null])(
        "goes to the dashboard for %p",
        (value) => {
            expect(afterSignInPath(value)).toBe("/dashboard");
        },
    );
});
