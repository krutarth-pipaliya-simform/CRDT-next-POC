/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { render, screen, within } from "@testing-library/react";

import * as announcements from "@/app/(content)/(lists)/announcements/page";
import * as blog from "@/app/(content)/(lists)/blog/page";
import * as changelog from "@/app/(content)/(lists)/changelog/page";
import * as docs from "@/app/(content)/(lists)/docs/page";
import * as article from "@/app/(content)/blog/[slug]/page";
import * as doc from "@/app/(content)/docs/[slug]/page";
import { fetchBySlug, fetchCollection } from "@/features/cms/lib/cms-client";

jest.mock("@/features/cms/lib/cms-client", () => ({
    ...jest.requireActual("@/features/cms/lib/cms-client"),
    fetchBySlug: jest.fn(),
    fetchCollection: jest.fn(),
}));

const base = { id: 1, publishedAt: "2026-03-01T12:00:00Z" };
const body = [
    { type: "paragraph", children: [{ type: "text", text: "The body." }] },
];
const post = {
    ...base,
    documentId: "a1",
    title: "How we merge",
    slug: "how-we-merge",
    excerpt: "In short",
    author: "Ada",
    category: "Engineering",
    body,
};
const guide = (slug: string, section: string) => ({
    ...base,
    documentId: slug,
    title: `Guide ${slug}`,
    slug,
    section,
    summary: `About ${slug}`,
    body,
});

const cms = (items: unknown[], page = 1, pageCount = 1) =>
    jest.mocked(fetchCollection).mockResolvedValue({
        success: true,
        data: {
            items,
            pagination: { page, pageSize: 5, pageCount, total: items.length },
        },
    } as never);

type Page = (props: never) => Promise<ReactElement>;
const show = async (page: Page, props: object = {}) =>
    render(
        await page({
            params: Promise.resolve({ slug: "s" }),
            searchParams: Promise.resolve({}),
            ...props,
        } as never),
    );

const LISTS: [string, Page][] = [
    ["blog", blog.default],
    ["announcements", announcements.default],
    ["changelog", changelog.default],
    ["docs", docs.default],
];

it.each(LISTS)("%s says when the CMS does not answer", async (_, page) => {
    jest.mocked(fetchCollection).mockResolvedValue({
        success: false,
        notConfigured: false,
        error: "The CMS did not answer.",
    } as never);
    await show(page);
    expect(screen.getByText("The CMS did not answer.")).toBeInTheDocument();
});

it.each(LISTS)("%s says when nothing is published yet", async (_, page) => {
    cms([]);
    await show(page);
    expect(screen.getByText(/^No .* yet$/)).toBeInTheDocument();
});

it.each(LISTS.slice(0, 3))(
    "%s asks for the page in the address, and says when there is none",
    async (name, page) => {
        cms([], 9, 3);
        await show(page, { searchParams: Promise.resolve({ page: "9" }) });
        expect(jest.mocked(fetchCollection).mock.calls[0][2]).toMatchObject({
            page: 9,
        });
        expect(screen.getByText("There is no page 9")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Last page" })).toHaveAttribute(
            "href",
            `/${name}?page=3`,
        );
    },
);

it("lists articles with their byline", async () => {
    cms([post]);
    await show(blog.default);
    const card = within(screen.getByRole("listitem"));
    expect(card.getByRole("link", { name: post.title })).toHaveAttribute(
        "href",
        "/blog/how-we-merge",
    );
    expect(card.getByText("Ada · Mar 1, 2026")).toBeInTheDocument();
});

it("shows a release once with a single v", async () => {
    cms([
        {
            ...base,
            documentId: "r1",
            version: "v1.2.0",
            title: "Boards",
            slug: "v1-2-0",
            releaseDate: "2026-04-02",
            body,
        },
    ]);
    await show(changelog.default);
    expect(screen.getByText("v1.2.0")).toBeInTheDocument();
    expect(screen.getByText("Apr 2, 2026")).toBeInTheDocument();
});

it("groups guides by section, in the CMS's order", async () => {
    cms([guide("a", "Start"), guide("b", "Boards"), guide("c", "Start")]);
    await show(docs.default);
    expect(
        screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Start", "Boards"]);
    expect(screen.getAllByRole("link").map((el) => el.textContent)).toEqual([
        "Guide a",
        "Guide c",
        "Guide b",
    ]);
});

describe.each([
    ["an article", article, post, "Blog"],
    ["a guide", doc, guide("s", "Start"), "Documentation"],
])("%s", (_, page, content, back) => {
    it("shows its content and names the tab after it", async () => {
        jest.mocked(fetchBySlug).mockResolvedValue({
            success: true,
            data: content,
        } as never);
        const { title } = await page.generateMetadata({
            params: Promise.resolve({ slug: "s" }),
        } as never);
        expect(title).toBe(content.title);
        await show(page.default);
        expect(
            screen.getByRole("heading", { level: 1, name: content.title }),
        ).toBeInTheDocument();
        expect(screen.getByText("The body.")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: back })).toBeInTheDocument();
    });

    it("says when the CMS does not answer", async () => {
        jest.mocked(fetchBySlug).mockResolvedValue({
            success: false,
            notConfigured: true,
            error: "No CMS is set up.",
        } as never);
        await show(page.default);
        expect(screen.getByText("No CMS is set up.")).toBeInTheDocument();
    });
});

it("does not send a malformed slug to the CMS", async () => {
    for (const page of [article, doc]) {
        await expect(
            page.generateMetadata({
                params: Promise.resolve({ slug: "../users" }),
            } as never),
        ).resolves.toEqual({ title: "Page not found" });
    }
    expect(fetchBySlug).not.toHaveBeenCalled();
});
