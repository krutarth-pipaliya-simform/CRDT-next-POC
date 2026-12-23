import { existsSync } from "node:fs";
import path from "node:path";

import {
    getArticleBySlug,
    getDocBySlug,
} from "@/features/cms/queries/get-content";

import * as article from "./blog/[slug]/page";
import * as doc from "./docs/[slug]/page";
import * as notFoundPage from "./not-found";

jest.mock("@/features/cms/queries/get-content");

const props = { params: Promise.resolve({ slug: "gone" }) } as never;

describe.each([
    ["blog", article, getArticleBySlug],
    ["docs", doc, getDocBySlug],
])("a missing %s slug", (route, page, query) => {
    beforeEach(() => {
        jest.mocked(query).mockResolvedValue({ success: true, data: null });
    });

    it("has a fitting title and calls notFound()", async () => {
        expect(await page.generateMetadata(props)).toEqual({
            title: "Page not found",
        });
        // The one Next uses when the response is a 404 document.
        expect(notFoundPage.metadata.title).toBe("Page not found");
        await expect(page.default(props)).rejects.toMatchObject({
            digest: "NEXT_HTTP_ERROR_FALLBACK;404",
        });
    });

    // A loading file anywhere above the page starts the stream, and with it
    // a 200, before the slug is looked up.
    it("has no loading boundary above it", () => {
        const app = path.join(process.cwd(), "src/app");
        for (const segment of [
            "",
            "(content)",
            `(content)/${route}`,
            `(content)/${route}/[slug]`,
        ]) {
            expect(existsSync(path.join(app, segment, "loading.tsx"))).toBe(
                false,
            );
        }
    });
});
