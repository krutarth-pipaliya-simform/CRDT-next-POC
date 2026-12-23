/**
 * @jest-environment jsdom
 */
import { Editor } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import StarterKit from "@tiptap/starter-kit";

import { applyLink } from "@/features/document/lib/apply-link";

let editor: Editor;

beforeEach(() => {
    editor = new Editor({
        extensions: [StarterKit, Link.configure({ openOnClick: false })],
        content: "<p>docs</p>",
    });
    editor.commands.selectAll();
});
afterEach(() => editor.destroy());

const href = () => editor.getAttributes("link").href;

it("stores a bare domain as an https address", () => {
    expect(applyLink(editor, "example.com")).toBe(true);
    expect(href()).toBe("https://example.com/");
});

it("refuses javascript: and leaves the text as it was", () => {
    const before = editor.getHTML();
    expect(applyLink(editor, "javascript:alert(1)")).toBe(false);
    expect(editor.getHTML()).toBe(before);
});

it("removes the link when the field is empty", () => {
    applyLink(editor, "example.com");
    expect(applyLink(editor, " ")).toBe(true);
    expect(href()).toBeUndefined();
});
