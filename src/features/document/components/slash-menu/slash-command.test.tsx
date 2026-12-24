/**
 * @jest-environment jsdom
 */
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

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
