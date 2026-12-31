import type { Editor } from "@tiptap/core";

import { normalizeLinkUrl } from "./editor-urls";

export const INVALID_LINK_MESSAGE =
    "That is not a web address. Try something like https://example.com.";

/**
 * Puts the typed address on the selected text, or removes the link when the
 * field is empty. False when the address is refused: nothing changes, so the
 * caller keeps its field open.
 */
export function applyLink(editor: Editor, typed: string): boolean {
    const chain = () => editor.chain().focus().extendMarkRange("link");

    if (typed.trim().length === 0) {
        chain().unsetLink().run();
        return true;
    }

    const href = normalizeLinkUrl(typed);
    return href !== null && chain().setLink({ href }).run();
}
