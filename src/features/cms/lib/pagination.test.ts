import { isPageOutOfRange, pageHref } from "@/features/cms/lib/pagination";
import { pageParamSchema } from "@/features/cms/schemas/content";

const pagination = (page: number, pageCount: number) => ({
    page,
    pageCount,
    pageSize: 6,
    total: pageCount * 6,
});

describe("isPageOutOfRange", () => {
    it("is true only past the last page", () => {
        expect(isPageOutOfRange(pagination(99, 2))).toBe(true);
        expect(isPageOutOfRange(pagination(3, 2))).toBe(true);
        expect(isPageOutOfRange(pagination(2, 2))).toBe(false);
        expect(isPageOutOfRange(pagination(1, 2))).toBe(false);
    });

    it("leaves a list with nothing published to its empty state", () => {
        expect(isPageOutOfRange(pagination(1, 0))).toBe(false);
        expect(isPageOutOfRange(pagination(99, 0))).toBe(false);
    });
});

describe("pageHref", () => {
    it("gives page 1 no query string", () => {
        expect(pageHref("/blog", 1)).toBe("/blog");
        expect(pageHref("/blog", 2)).toBe("/blog?page=2");
    });
});

describe("pageParamSchema", () => {
    it.each([undefined, "", "abc", "0", "-3", "1.5", "Infinity"])(
        "reads the invalid page %p as page 1",
        (value) => {
            expect(pageParamSchema.parse(value)).toBe(1);
        },
    );
});
