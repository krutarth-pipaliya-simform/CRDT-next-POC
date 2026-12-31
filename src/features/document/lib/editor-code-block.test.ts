/**
 * @jest-environment jsdom
 */
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { toast } from "sonner";

import { EditorCodeBlock } from "@/features/document/lib/editor-code-block";

jest.mock("sonner", () => ({ toast: jest.fn() }));

let editor: Editor;

beforeEach(() => {
    editor = new Editor({
        extensions: [
            StarterKit.configure({ codeBlock: false }),
            EditorCodeBlock,
        ],
        content: "<p>before</p><pre><code>code</code></pre>",
    });
});
afterEach(() => editor.destroy());

const pressSelectAll = () =>
    editor.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", {
            key: "a",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }),
    );
const selectedText = () => {
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, "|");
};

it("selects the code block first, then the whole document", () => {
    editor.commands.setTextSelection(11);

    pressSelectAll();
    expect(selectedText()).toBe("code");
    expect(toast).toHaveBeenLastCalledWith(
        "Code block selected",
        expect.anything(),
    );

    pressSelectAll();
    expect(selectedText()).toBe("before|code");
    expect(toast).toHaveBeenLastCalledWith(
        "Entire document selected",
        expect.anything(),
    );
});

it("selects the whole document at once from outside a code block", () => {
    editor.commands.setTextSelection(2);
    pressSelectAll();
    expect(selectedText()).toBe("before|code");
    expect(toast).not.toHaveBeenCalled();
});

it("keeps the original's shortcuts", () => {
    editor.commands.setTextSelection(2);
    editor.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", {
            key: "c",
            ctrlKey: true,
            altKey: true,
            bubbles: true,
        }),
    );
    expect(editor.getHTML()).toContain("<pre");
    expect(editor.isActive("codeBlock")).toBe(true);
});
