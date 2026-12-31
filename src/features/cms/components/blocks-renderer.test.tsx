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

it("keeps line breaks typed inside a block", () => {
    const container = show(
        {
            type: "paragraph",
            children: [text("Line one\nLine two", { bold: true })],
        },
        { type: "quote", children: [text("Said\r\ntwice")] },
        { type: "code", children: [text("a\nb")] },
    );
    expect(container.querySelector("strong")?.innerHTML).toBe(
        "Line one<br>Line two",
    );
    expect(container.querySelector("blockquote span")?.innerHTML).toBe(
        "Said<br>twice",
    );
    expect(container.querySelector("pre code")?.innerHTML).toBe("a\nb");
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

const item = (value: string) => ({
    type: "list-item",
    children: [text(value)],
});
const list = (format: "ordered" | "unordered", ...children: unknown[]) => ({
    type: "list",
    format,
    children,
});
const itemsOf = (el: Element | null) => [...(el?.children ?? [])];

it("puts an inner list inside the item it follows, at every level", () => {
    const container = show(
        list(
            "ordered",
            item("One"),
            list(
                "unordered",
                item("Inner"),
                list("ordered", item("Deep")),
                item("Inner again"),
            ),
            list("ordered", item("Second inner list")),
            item("Two"),
        ),
    );
    const outer = container.querySelector("ol");
    const [one, two, ...others] = itemsOf(outer);
    expect(others).toEqual([]);
    expect([...one!.children].map((el) => el.tagName)).toEqual([
        "SPAN",
        "UL",
        "OL",
    ]);
    expect(two).toHaveTextContent(/^Two$/);
    expect(
        container.querySelector("ol > li > ul > li > ol > li"),
    ).toHaveTextContent(/^Deep$/);
    expect(itemsOf(one!.querySelector("ul"))).toHaveLength(2);
    // Only items directly inside a list.
    expect(container.querySelectorAll(":is(ol, ul) > :not(li)")).toHaveLength(
        0,
    );
    // Numbered by the browser: nothing overrides it.
    expect(container.querySelector("li[value]")).toBeNull();
});

it.each(["ordered", "unordered"] as const)(
    "gives an inner list with no item before it an unmarked one (%s)",
    (format) => {
        const container = show(
            list(format, list("unordered", item("Inner")), item("First")),
        );
        const [holder, first] = itemsOf(container.querySelector("ol, ul"));
        expect(holder!.tagName).toBe("LI");
        expect(holder).toHaveClass("list-none");
        expect(holder!.querySelector("ul > li")).toHaveTextContent("Inner");
        expect(first).toHaveTextContent("First");
        // Numbered 0, so the first real item is still number 1.
        expect(holder!.getAttribute("value")).toBe(
            format === "ordered" ? "0" : null,
        );
        expect(first).not.toHaveAttribute("value");
    },
);

it("keeps the line of an empty item above its inner list", () => {
    const container = show(
        list("ordered", item(""), list("ordered", item("Inner")), item("")),
    );
    const [withList, alone] = itemsOf(container.querySelector("ol"));
    expect([...withList!.children].map((el) => el.tagName)).toEqual([
        "SPAN",
        "BR",
        "OL",
    ]);
    expect(alone!.querySelector("br")).toBeNull();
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
