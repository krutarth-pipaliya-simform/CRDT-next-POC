/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { BlocksRenderer } from "@/features/cms/components/blocks-renderer";
import { blocksSchema } from "@/features/cms/schemas/blocks";

jest.mock("@/features/cms/lib/cms-config", () => ({
    getCmsContext: () => ({
        success: true,
        data: { baseUrl: "https://cms.test" },
    }),
}));

const text = (value: string, marks = {}) => ({
    type: "text",
    text: value,
    ...marks,
});
const link = (url: string) => ({
    type: "link",
    url,
    children: [text(`to ${url}`)],
});
/** As the CMS sends it: parsed first, then rendered. */
const show = (...blocks: unknown[]) =>
    render(<BlocksRenderer blocks={blocksSchema.parse(blocks)} />).container;

it("keeps every mark on a piece of text", () => {
    const all = { bold: true, italic: true, underline: true, code: true };
    show({
        type: "paragraph",
        children: [
            text("plain "),
            text("marked", { ...all, strikethrough: true }),
        ],
    });
    const marked = screen.getByText("marked");
    for (const tag of ["code", "strong", "em", "u", "s"]) {
        expect(marked.closest(tag)).not.toBeNull();
    }
    expect(screen.getByText("plain").closest("strong")).toBeNull();
});

it("links only to safe addresses", () => {
    show({
        type: "paragraph",
        children: [
            link("/docs/start"),
            link("https://example.com/"),
            link("javascript:alert(1)"),
        ],
    });
    const [inside, outside, ...others] = screen.getAllByRole("link");
    expect(inside).toHaveAttribute("href", "/docs/start");
    expect(inside).not.toHaveAttribute("rel");
    expect(outside).toHaveAttribute("href", "https://example.com/");
    expect(outside).toHaveAttribute("rel", "noopener noreferrer");
    expect(others).toEqual([]);
    expect(screen.getByText(/javascript/)).toBeInTheDocument();
});

it("keeps the page's own title the only first-level heading", () => {
    show(
        ...[1, 2, 3, 6].map((level) => ({
            type: "heading",
            level,
            children: [text(`Level ${level}`)],
        })),
    );
    expect(screen.getAllByRole("heading").map((el) => el.tagName)).toEqual([
        "H2",
        "H2",
        "H3",
        "H4",
    ]);
});

it("nests lists, numbered or not", () => {
    const item = (value: string) => ({
        type: "list-item",
        children: [text(value)],
    });
    const container = show({
        type: "list",
        format: "ordered",
        children: [
            item("One"),
            { type: "list", format: "unordered", children: [item("Inner")] },
        ],
    });
    expect(container.querySelector("ol > li")).toHaveTextContent("One");
    expect(container.querySelector("ol > ul > li")).toHaveTextContent("Inner");
});

it("shows quotes, and code as plain text", () => {
    const container = show(
        { type: "quote", children: [text("Said")] },
        {
            type: "code",
            children: [text("npm "), { ...link("/x"), children: [text("ci")] }],
        },
    );
    expect(container.querySelector("blockquote")).toHaveTextContent("Said");
    expect(container.querySelector("pre code")?.innerHTML).toBe("npm ci");
});

it("finds an uploaded image on the CMS, and drops what it cannot show", () => {
    const container = show(
        {
            type: "image",
            image: { url: "/uploads/a.png", alternativeText: "A chart" },
        },
        { type: "image", image: { url: "javascript:alert(1)" } },
        { type: "hologram" },
        { type: "paragraph", children: [text("After")] },
    );
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByAltText("A chart")).toHaveAttribute(
        "src",
        "https://cms.test/uploads/a.png",
    );
    expect(container.querySelector("p")).toHaveTextContent("After");
});
