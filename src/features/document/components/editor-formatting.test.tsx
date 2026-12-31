/**
 * @jest-environment jsdom
 */
import type { ReactNode } from "react";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Highlight from "@tiptap/extension-highlight";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import Underline from "@tiptap/extension-underline";
import { Editor, type BubbleMenuProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { EditorBubbleMenu } from "@/features/document/components/bubble-menu";
import { EditorToolbar } from "@/features/document/components/editor-toolbar";
import { getSuggestionItems } from "@/features/document/components/slash-menu/slash-command";
import { TableControls } from "@/features/document/components/table-controls";
import { INVALID_LINK_MESSAGE } from "@/features/document/lib/apply-link";
import { EditorLink } from "@/features/document/lib/editor-link";
import { lowlight } from "@/features/document/lib/syntax-highlighter";

jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));

// The real one floats over a measured selection, which jsdom cannot give it.
let shouldShow: BubbleMenuProps["shouldShow"];
jest.mock("@tiptap/react", () => ({
    ...jest.requireActual("@tiptap/react"),
    BubbleMenu: (props: BubbleMenuProps & { children: ReactNode }) => {
        shouldShow = props.shouldShow;
        return <div>{props.children}</div>;
    },
}));

let editor: Editor;

beforeEach(() => {
    editor = new Editor({
        element: document.body.appendChild(document.createElement("div")),
        content: "<p>word</p>",
        extensions: [
            StarterKit.configure({ codeBlock: false }),
            CodeBlockLowlight.configure({ lowlight }),
            Highlight,
            Underline,
            EditorLink,
            TextAlign.configure({ types: ["heading", "paragraph"] }),
            TaskList,
            TaskItem,
            Table,
            TableRow,
            TableHeader,
            TableCell,
        ],
    });
    editor.commands.setTextSelection({ from: 1, to: 5 });
});
afterEach(() => {
    editor.destroy();
    document.body.replaceChildren();
});

// Not by role: that is slow over this many buttons.
const button = (name: string) =>
    screen.getByLabelText(name, { selector: "button" });
const page = () => {
    const root = document.createElement("div");
    root.innerHTML = editor.getHTML();
    return root;
};

const MARKS: [string, string][] = [
    ["Bold", "strong"],
    ["Italic", "em"],
    ["Underline", "u"],
    ["Strikethrough", "s"],
    ["Inline code", "code"],
    ["Highlight", "mark"],
];
const BLOCKS: [string, string][] = [
    ["Heading 1", "h1"],
    ["Heading 2", "h2"],
    ["Heading 3", "h3"],
    ["Heading 4", "h4"],
    ["Bullet list", "ul:not([data-type]) > li"],
    ["Numbered list", "ol > li"],
    ["Checklist", 'ul[data-type="taskList"] > li'],
    ["Code block", "pre > code"],
    ["Quote", "blockquote"],
];

describe("the toolbar", () => {
    const openImages = jest.fn();
    const show = (disabled = false) =>
        render(
            <EditorToolbar
                editor={editor}
                onOpenImageDialog={openImages}
                disabled={disabled}
            />,
        );

    it.each([...MARKS, ...BLOCKS])(
        "%s formats the selection, and undoes it",
        async (name, selector) => {
            show();
            await userEvent.click(button(name));
            expect(page().querySelector(selector)).toHaveTextContent("word");
            expect(button(name)).toHaveAttribute("aria-pressed", "true");
            await userEvent.click(button(name));
            expect(page().querySelector(selector)).toBeNull();
            expect(button(name)).toHaveAttribute("aria-pressed", "false");
        },
    );

    it.each([
        ["Align centre", "center"],
        ["Align right", "right"],
        ["Justify", "justify"],
        ["Align left", "left"],
    ])("%s aligns the paragraph", async (name, value) => {
        editor.commands.setTextAlign(value === "left" ? "right" : "left");
        show();
        await userEvent.click(button(name));
        expect(editor.isActive({ textAlign: value })).toBe(true);
        expect(button(name)).toHaveAttribute("aria-pressed", "true");
    });

    it("turns a heading back into a paragraph", async () => {
        editor.commands.setHeading({ level: 2 });
        show();
        await userEvent.click(button("Paragraph"));
        expect(page().innerHTML).toBe("<p>word</p>");
    });

    it("inserts a table and a divider", async () => {
        editor.commands.setTextSelection(5);
        show();
        await userEvent.click(button("Divider line"));
        expect(page().querySelector("hr")).not.toBeNull();
        await userEvent.click(button("Insert table"));
        expect(page().querySelectorAll("tr")).toHaveLength(3);
        expect(page().querySelectorAll("th")).toHaveLength(3);
    });

    it("undoes and redoes, only when there is something to", async () => {
        show();
        expect(button("Undo")).toHaveAttribute("aria-disabled", "true");
        await userEvent.click(button("Bold"));
        await userEvent.click(button("Undo"));
        expect(page().querySelector("strong")).toBeNull();
        await userEvent.click(button("Redo"));
        expect(page().querySelector("strong")).not.toBeNull();
    });

    it("changes nothing while it is disabled", () => {
        show(true);
        const before = editor.getHTML();
        // `click()`: the pointer itself is already kept off by CSS.
        for (const tool of screen.getAllByRole("button")) tool.click();
        expect(editor.getHTML()).toBe(before);
        expect(openImages).not.toHaveBeenCalled();
    });

    it("is one tab stop, with arrow keys inside", async () => {
        show();
        expect(button("Undo")).toHaveProperty("tabIndex", 0);
        act(() => button("Undo").focus());
        await userEvent.keyboard("{ArrowRight}");
        expect(button("Redo")).toHaveFocus();
        await userEvent.keyboard("{Home}{ArrowLeft}");
        expect(button("Divider line")).toHaveFocus();
        await userEvent.keyboard("{Home}{End}");
        expect(button("Divider line")).toHaveFocus();
        expect(
            screen.getAllByRole("button").filter((el) => el.tabIndex === 0),
        ).toEqual([button("Divider line")]);
    });
});

describe.each([
    [
        "the toolbar",
        "Set link",
        () => <EditorToolbar editor={editor} onOpenImageDialog={() => {}} />,
        () => button("Link"),
    ],
    [
        "the bubble menu",
        "Set",
        () => <EditorBubbleMenu editor={editor} />,
        () => editor.view.dom,
    ],
])("links from %s", (_, submit, menu, focusAfterCancel) => {
    const address = () => screen.queryByLabelText("Link address");
    const type = async (url: string) => {
        render(menu());
        await userEvent.click(button("Link"));
        await userEvent.type(screen.getByLabelText("Link address"), url);
    };
    const href = () => page().querySelector("a")?.getAttribute("href");

    it("links the selection", async () => {
        await type("https://example.com/");
        await userEvent.click(screen.getByText(submit));
        expect(href()).toBe("https://example.com/");
        expect(address()).toBeNull();
    });

    it("leaves Enter to an input method while it composes", async () => {
        await type("https://example.com/");
        const input = screen.getByLabelText("Link address");
        fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
        expect(href()).toBeUndefined();
        fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
        expect(href()).toBe("https://example.com/");
    });

    it("refuses an unsafe address and keeps it for correction", async () => {
        await type("javascript:alert(1){Enter}");
        expect(toast.error).toHaveBeenCalledWith(INVALID_LINK_MESSAGE);
        expect(href()).toBeUndefined();
        expect(address()).toHaveValue("javascript:alert(1)");
    });

    it("asks for a link anew after going back to the text", async () => {
        editor.commands.setContent(
            '<p>word <a href="https://old.test/">other</a> last</p>',
        );
        editor.commands.setTextSelection({ from: 1, to: 5 });
        render(menu());
        const select = (from: number, to: number) =>
            act(() => {
                editor.view.dom.focus();
                editor.commands.setTextSelection({ from, to });
            });

        await userEvent.click(button("Link"));
        await userEvent.type(screen.getByLabelText("Link address"), "one.test");
        select(6, 11);
        expect(address()).toBeNull();
        await userEvent.click(button("Link"));
        expect(address()).toHaveValue("https://old.test/");
        select(12, 16);
        await userEvent.click(button("Link"));
        expect(address()).toHaveValue("");
    });

    it("keeps the link field while a colleague's edit moves the selection", async () => {
        render(menu());
        await userEvent.click(button("Link"));
        await userEvent.type(screen.getByLabelText("Link address"), "one");
        act(() => editor.view.dispatch(editor.state.tr.insertText("Hey ", 1)));
        expect(editor.state.selection.from).toBe(5);
        expect(screen.getByLabelText("Link address")).toHaveValue("one");
        expect(screen.getByLabelText("Link address")).toHaveFocus();
    });

    it("starts from the link that is there, and can be left alone", async () => {
        editor.commands.setLink({ href: "https://old.test/" });
        render(menu());
        await userEvent.click(button("Link"));
        expect(address()).toHaveValue("https://old.test/");
        await userEvent.keyboard("x{Escape}");
        expect(address()).toBeNull();
        await userEvent.click(button("Link"));
        await userEvent.click(button("Cancel link"));
        expect(href()).toBe("https://old.test/");
    });

    it.each([
        ["Escape", () => userEvent.keyboard("{Escape}")],
        ["the cancel button", () => userEvent.click(button("Cancel link"))],
    ])("keeps the keyboard's place after %s", async (_way, cancel) => {
        render(menu());
        await userEvent.click(button("Link"));
        expect(address()).toHaveFocus();
        await cancel();
        expect(address()).toBeNull();
        expect(focusAfterCancel()).toHaveFocus();
        const { from, to } = editor.state.selection;
        expect([from, to]).toEqual([1, 5]);
    });

    it("leaves focus where the person put it by pressing elsewhere", async () => {
        render(
            <>
                {menu()}
                <button type="button">Elsewhere</button>
            </>,
        );
        await userEvent.click(button("Link"));
        await userEvent.click(screen.getByText("Elsewhere"));
        expect(screen.getByText("Elsewhere")).toHaveFocus();

        await userEvent.click(screen.getByLabelText("Link address"));
        act(() => editor.view.focus());
        expect(address()).toBeNull();
        expect(editor.view.dom).toHaveFocus();
    });
});

describe("the bubble menu", () => {
    it.each(MARKS)("%s formats the selection", async (name, selector) => {
        render(<EditorBubbleMenu editor={editor} />);
        await userEvent.click(button(name));
        expect(page().querySelector(selector)).toHaveTextContent("word");
        expect(button(name)).toHaveAttribute("aria-pressed", "true");
    });

    it.each([
        ["Align centre", "center"],
        ["Align right", "right"],
    ])("%s aligns the paragraph", async (name, value) => {
        render(<EditorBubbleMenu editor={editor} />);
        await userEvent.click(button(name));
        expect(editor.isActive({ textAlign: value })).toBe(true);
    });

    it("shows for selected text that may be edited", () => {
        const shows = () => shouldShow?.({ editor } as never);
        const { rerender } = render(<EditorBubbleMenu editor={editor} />);
        expect(shows()).toBe(true);
        rerender(<EditorBubbleMenu editor={editor} isReadOnly />);
        expect(shows()).toBe(false);
        rerender(<EditorBubbleMenu editor={editor} />);
        act(() => void editor.commands.setTextSelection(2));
        expect(shows()).toBe(false);
    });
});

it("changes the table the cursor is in, and is gone without one", async () => {
    const { rerender } = render(<TableControls editor={editor} />);
    expect(screen.queryByRole("toolbar")).toBeNull();
    editor.commands.setContent("<p></p>");
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    rerender(<TableControls editor={editor} />);

    const click = (title: string | RegExp) =>
        userEvent.click(screen.getByTitle(title));
    const size = () => {
        const rows = page().querySelectorAll("tr");
        return [rows.length, rows[0]?.children.length];
    };
    await click(/row below/i);
    await click(/column after/i);
    expect(size()).toEqual([3, 3]);
    await click(/delete.*row/i);
    await click(/delete.*column/i);
    expect(size()).toEqual([2, 2]);
    await click(/delete.*table/i);
    expect(page().querySelector("table")).toBeNull();
});

it.each([
    ["Heading 1", "h1"],
    ["Heading 2", "h2"],
    ["Heading 3", "h3"],
    ["Heading 4", "h4"],
    ["Bullet List", "ul > li"],
    ["Numbered List", "ol > li"],
    ["Checklist", 'ul[data-type="taskList"] > li'],
    ["Code Block", "pre"],
    ["Quote", "blockquote"],
    ["Table", "table"],
    ["Divider", "hr"],
])("the %s command replaces what was typed to find it", (title, selector) => {
    editor.commands.setContent("<p>/x</p>");
    const [item] = getSuggestionItems({ query: title });
    item.command({ editor, range: { from: 1, to: 3 } });
    expect(page().querySelector(selector)).not.toBeNull();
    expect(editor.getText()).not.toContain("/x");
});
