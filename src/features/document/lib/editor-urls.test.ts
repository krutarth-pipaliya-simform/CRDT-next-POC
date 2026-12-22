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
        ["localhost:3000/x", "https://localhost:3000/x"],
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

    it.each([...DANGEROUS, "not a url", "hello", "https://", "", "ftp://a.b"])(
        "refuses %j",
        (typed) => {
            expect(normalizeLinkUrl(typed)).toBeNull();
        },
    );

    it("never keeps a path that leaves the site once resolved", () => {
        expect(normalizeLinkUrl("/\\evil.example")).toBe(
            "https://evil.example/",
        );
    });
});

describe("normalizeImageUrl", () => {
    it.each([
        ["https://example.com/my pic.png", "https://example.com/my%20pic.png"],
        ["example.com/a.png", "https://example.com/a.png"],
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
