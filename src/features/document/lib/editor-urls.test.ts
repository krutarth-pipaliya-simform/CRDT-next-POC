import {
    normalizeImageUrl,
    normalizeLinkUrl,
} from "@/features/document/lib/editor-urls";

const DANGEROUS = [
    "javascript:alert(1)",
    " JaVaScRiPt:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
];

describe("normalizeLinkUrl", () => {
    it.each([
        ["example.com", "https://example.com/"],
        ["  www.example.com/a?b=1#c ", "https://www.example.com/a?b=1#c"],
        ["example.com:8080/a", "https://example.com:8080/a"],
        ["localhost:3000/x", "http://localhost:3000/x"],
        ["LocalHost", "http://localhost/"],
        ["localhost:443", "http://localhost:443/"],
        ["app.localhost:3000", "http://app.localhost:3000/"],
        ["127.0.0.1:8080/a?b=1#c", "http://127.0.0.1:8080/a?b=1#c"],
        ["[::1]:3000/x", "http://[::1]:3000/x"],
        ["//localhost:3000/x", "http://localhost:3000/x"],
        ["https://localhost:3000/x", "https://localhost:3000/x"],
        ["localhost.example.com", "https://localhost.example.com/"],
        ["localhost.example.com:3000", "https://localhost.example.com:3000/"],
        ["notlocalhost.com", "https://notlocalhost.com/"],
        ["127.0.0.1.example.com", "https://127.0.0.1.example.com/"],
        ["example.com/localhost", "https://example.com/localhost"],
        ["localhost@example.com/a", "https://localhost@example.com/a"],
        ["//example.com/a", "https://example.com/a"],
        ["http://example.com/a", "http://example.com/a"],
        ["https://intranet/a", "https://intranet/a"],
        ["ada@example.com", "mailto:ada@example.com"],
        ["mailto:ada@example.com", "mailto:ada@example.com"],
        ["tel:+15550100", "tel:+15550100"],
        ["/dashboard", "/dashboard"],
        ["#notes", "#notes"],
    ])("stores %j as %j", (typed, stored) => {
        expect(normalizeLinkUrl(typed)).toBe(stored);
    });

    it.each([
        ...DANGEROUS,
        "not a url",
        "hello",
        "https://",
        "",
        "ftp://a.b",
        "notlocalhost:3000",
        "localhost:javascript",
        "localhost:3000@example.com",
        "[::2]:3000",
    ])("refuses %j", (typed) => {
        expect(normalizeLinkUrl(typed)).toBeNull();
    });

    it.each([
        ["a long run of dots", `a@${".".repeat(100_000)}/`],
        ["a long foreign host name", "ü.".repeat(100_000)],
    ])("refuses %s, and fast", (_name, typed) => {
        const start = performance.now();
        expect(normalizeLinkUrl(typed)).toBeNull();
        expect(normalizeImageUrl(typed)).toBeNull();
        expect(performance.now() - start).toBeLessThan(500);
    });

    it("keeps a long address, such as a signed one", () => {
        const url = `https://example.com/a?signature=${"f".repeat(4_000)}`;
        expect(normalizeLinkUrl(url)).toBe(url);
        expect(normalizeImageUrl(url)).toBe(url);
    });

    it("never keeps a path that leaves the site once resolved", () => {
        expect(normalizeLinkUrl("/\\evil.example")).toBe(
            "https://evil.example/",
        );
        expect(normalizeLinkUrl("/\\localhost.evil.example")).toBe(
            "https://localhost.evil.example/",
        );
    });
});

describe("normalizeImageUrl", () => {
    it.each([
        ["https://example.com/my pic.png", "https://example.com/my%20pic.png"],
        ["example.com/a.png", "https://example.com/a.png"],
        ["localhost:3000/a.png", "http://localhost:3000/a.png"],
        ["/api/uploads/documents/a.png", "/api/uploads/documents/a.png"],
    ])("stores %j as %j", (typed, stored) => {
        expect(normalizeImageUrl(typed)).toBe(stored);
    });

    it.each([
        ...DANGEROUS,
        "not a url",
        "",
        "#a",
        "data:image/png;base64,AAAA",
        "mailto:a@example.com",
    ])("refuses %j", (typed) => {
        expect(normalizeImageUrl(typed)).toBeNull();
    });
});
