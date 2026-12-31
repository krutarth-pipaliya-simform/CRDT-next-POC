import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { toast } from "sonner";

import { lowlight } from "./syntax-highlighter";

/**
 * TipTap's highlighted code block, except that Ctrl/Cmd+A selects the block
 * the caret is in first, and the whole document when pressed again.
 */
export const EditorCodeBlock = CodeBlockLowlight.extend({
    addKeyboardShortcuts() {
        return {
            ...this.parent?.(),
            "Mod-a": ({ editor }) => {
                const { selection } = editor.state;
                const { $from } = selection;
                if ($from.parent.type.name !== "codeBlock") return false;

                const start = $from.start();
                const end = $from.end();
                // If already fully selected, let the default select-all happen
                if (selection.from === start && selection.to === end) {
                    toast("Entire document selected", { duration: 2000 });
                    return false;
                }

                const result = editor.commands.setTextSelection({
                    from: start,
                    to: end,
                });
                toast("Code block selected", {
                    description:
                        "Press Ctrl+A again to select the entire document.",
                    duration: 2500,
                });
                return result;
            },
        };
    },
}).configure({
    lowlight,
    HTMLAttributes: {
        spellcheck: "false",
    },
});
