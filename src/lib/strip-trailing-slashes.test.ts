import { stripTrailingSlashes } from "@/lib/strip-trailing-slashes";

describe("stripTrailingSlashes", () => {
    it.each([
        ["https://a.test", "https://a.test"],
        ["https://a.test/", "https://a.test"],
        ["https://a.test///", "https://a.test"],
        ["https://a.test/base//path/", "https://a.test/base//path"],
        ["https://a.test/ ", "https://a.test/ "],
        ["///", ""],
        ["", ""],
    ])("turns %j into %j", (url, expected) => {
        expect(stripTrailingSlashes(url)).toBe(expected);
    });
});
