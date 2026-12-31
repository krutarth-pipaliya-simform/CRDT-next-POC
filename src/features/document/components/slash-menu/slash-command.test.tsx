/**
 * @jest-environment jsdom
 */
import { Editor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { act, render, waitFor } from "@testing-library/react";

import {
    createSlashCommandExtension,
    getSuggestionItems,
} from "@/features/document/components/slash-menu/slash-command";

let editor: Editor;

beforeEach(() => {
    editor = new Editor({
        element: document.body.appendChild(document.createElement("div")),
        extensions: [StarterKit, createSlashCommandExtension()],
    });
});
afterEach(() => {
    editor.destroy();
    document.body.replaceChildren();
});

const menu = () => document.querySelector('[data-testid="slash-menu"]');

/** Types text; the suggestion plugin loads its items asynchronously. */
async function type(text: string) {
    editor.commands.insertContent(text);
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Presses a key; true when the menu (or the editor) handled it. */
function press(key: string): boolean {
    const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
    });
    editor.view.dom.dispatchEvent(event);
    return event.defaultPrevented;
}

it("closes on Escape and stays closed while the same command is typed", async () => {
    await type("/");
    expect(menu()).not.toBeNull();

    expect(press("Escape")).toBe(true);
    expect(menu()).toBeNull();
    expect(editor.getText()).toBe("/");

    await type("he");
    expect(menu()).toBeNull();
    // The arrow keys belong to the editor again
    expect(press("ArrowDown")).toBe(false);
});

it("opens again for a new slash", async () => {
    await type("/");
    press("Escape");
    await type(" ");
    await type("/");
    expect(menu()).not.toBeNull();
});

it("closes when the slash is deleted", async () => {
    await type("/");
    editor.commands.clearContent();
    await type("a");
    expect(menu()).toBeNull();
});

it.each([
    ["a code block", "<pre><code>ls</code></pre>"],
    ["inline code", "<p><code>ls</code></p>"],
])("stays closed in %s", async (_, content) => {
    editor.commands.setContent(content);
    editor.commands.setTextSelection(3);
    // Typed text takes the marks around it, unlike `insertContent`.
    editor.view.dispatch(editor.state.tr.insertText(" /"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getText()).toBe("ls /");
    expect(menu()).toBeNull();

    const before = editor.getJSON().content?.[0].type;
    press("Enter");
    expect(editor.getText()).toContain("ls /");
    expect(editor.getJSON().content?.[0].type).toBe(before);
});

it.each([
    ["a heading", "<h2></h2>", 1],
    ["a list", "<ul><li><p></p></li></ul>", 3],
    ["a quote", "<blockquote><p></p></blockquote>", 2],
    ["text after inline code", "<p><code>ls</code> and </p>", 8],
])("opens in %s", async (_, content, caret) => {
    editor.commands.setContent(content, false, { preserveWhitespace: "full" });
    editor.commands.setTextSelection(caret);
    await type("/");
    expect(menu()).not.toBeNull();
});

describe("the commands shown", () => {
    // Only an editor inside `EditorContent` draws the list itself.
    beforeEach(() => {
        render(<EditorContent editor={editor} />);
    });

    it("leaves the keys to the editor when no command matches", async () => {
        await act(() => type("Look in /quot"));
        await waitFor(() => expect(menu()).toHaveTextContent("Quote"));
        await act(() => type("x"));
        expect(menu()?.textContent).toBe("");

        act(() => void press("Enter"));
        expect(editor.getJSON().content).toHaveLength(2);
        expect(editor.getText()).toContain("Look in /quotx");
    });

    it("comes back when the text matches a command again", async () => {
        await act(() => type("/quotx"));
        expect(menu()?.textContent).toBe("");
        act(() => void editor.commands.deleteRange({ from: 6, to: 7 }));
        await waitFor(() => expect(menu()).toHaveTextContent("Quote"));
        act(() => void press("Enter"));
        expect(editor.isActive("blockquote")).toBe(true);
    });
});

it("filters Image like every other item", () => {
    const titles = (query: string, onOpenImageDialog?: () => void) =>
        getSuggestionItems({ query, onOpenImageDialog }).map(
            (item) => item.title,
        );
    expect(titles("", jest.fn())).toContain("Image");
    expect(titles("ima", jest.fn())).toEqual(["Image"]);
    expect(titles("quote", jest.fn())).toEqual(["Quote"]);
    // Only with a dialog to open.
    expect(titles("")).not.toContain("Image");
});
