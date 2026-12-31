/**
 * @jest-environment jsdom
 */
import { Editor } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";

import { EditorLink } from "@/features/document/lib/editor-link";

let editor: Editor;

beforeEach(() => {
    editor = new Editor({
        extensions: [
            StarterKit,
            EditorLink.configure({
                openOnClick: false,
                defaultProtocol: "https",
            }),
        ],
        content: "<p>docs</p>",
    });
    editor.commands.selectAll();
});
afterEach(() => editor.destroy());

/** Runs the paste handlers in order; false means the text is replaced. */
function paste(text: string): boolean {
    const slice = new Slice(Fragment.from(editor.schema.text(text)), 0, 0);
    return (
        editor.view.someProp("handlePaste", (handle) =>
            handle(editor.view, new Event("paste") as ClipboardEvent, slice),
        ) ?? false
    );
}

it.each([
    ["localhost:3000/x", "http://localhost:3000/x"],
    ["localhost", "http://localhost/"],
    ["https://localhost:3000/x", "https://localhost:3000/x"],
    ["example.com", "https://example.com"],
])("links the selected text when %j is pasted over it", (text, href) => {
    expect(paste(text)).toBe(true);
    expect(editor.getText()).toBe("docs");
    expect(editor.getAttributes("link").href).toBe(href);
});

it.each(["localhost is down", "localhost:javascript", "file.txt"])(
    "leaves %j to the normal paste",
    (text) => {
        expect(paste(text)).toBe(false);
        expect(editor.isActive("link")).toBe(false);
    },
);

it("does nothing without a selection", () => {
    editor.commands.setTextSelection(1);
    expect(paste("localhost:3000/x")).toBe(false);
});

it("does not link inside a code block", () => {
    editor.commands.setContent("<pre><code>docs</code></pre>");
    editor.commands.setTextSelection({ from: 1, to: 5 });
    expect(paste("localhost:3000/x")).toBe(false);
});
