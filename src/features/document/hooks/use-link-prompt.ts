"use client";

import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";

/**
 * Whether a menu's link field is open. The field belongs to one selection, so
 * going back to the text closes it; a colleague's edit moves the selection
 * without focusing the editor, and leaves it open.
 */
export function useLinkPrompt(editor: Editor | null) {
    const [isLinkPromptOpen, setIsLinkPromptOpen] = useState(false);

    useEffect(() => {
        if (!editor) return;
        const close = () => setIsLinkPromptOpen(false);
        editor.on("focus", close);
        return () => {
            editor.off("focus", close);
        };
    }, [editor]);

    return { isLinkPromptOpen, setIsLinkPromptOpen };
}
