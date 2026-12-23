/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { ContentPageMissing } from "@/features/cms/components/content-page-missing";
import { ContentPagination } from "@/features/cms/components/content-pagination";

const pagination = { page: 2, pageSize: 6, pageCount: 2, total: 8 };

describe("ContentPagination", () => {
    it("links the neighbouring pages", () => {
        render(<ContentPagination basePath="/blog" pagination={pagination} />);
        expect(screen.getByText(/Page 2 of 2/)).toBeVisible();
        expect(screen.getByRole("link", { name: "Newer" })).toHaveAttribute(
            "href",
            "/blog",
        );
        expect(screen.queryByRole("link", { name: "Older" })).toBeNull();
    });

    it("never counts a page past the last one", () => {
        const { container } = render(
            <ContentPagination
                basePath="/blog"
                pagination={{ ...pagination, page: 99 }}
            />,
        );
        expect(container).toBeEmptyDOMElement();
    });
});

describe("ContentPageMissing", () => {
    it("says where the list ends and links back into it", () => {
        render(
            <ContentPageMissing
                basePath="/blog"
                pagination={{ ...pagination, page: 99 }}
            />,
        );
        expect(screen.getByText("There is no page 99")).toBeVisible();
        expect(screen.getByText("This list ends at page 2.")).toBeVisible();
        expect(screen.getByRole("link", { name: "Newest" })).toHaveAttribute(
            "href",
            "/blog",
        );
        expect(screen.getByRole("link", { name: "Last page" })).toHaveAttribute(
            "href",
            "/blog?page=2",
        );
    });
});
