import Link from "@tiptap/extension-link";
import { Plugin, PluginKey } from "@tiptap/pm/state";

import { normalizeLinkUrl } from "./editor-urls";

/** `localhost`, alone or with a port or path: the local host TipTap links. */
const PASTED_LOCALHOST = /^localhost(?:[:/?#]\S*)?$/i;

/**
 * TipTap's link, except that `localhost:3000` pasted over a selection is
 * stored as the link field stores it (`http://`), not with the default
 * `https://`. Every other paste goes on to TipTap's own handling.
 */
export const EditorLink = Link.extend({
    addProseMirrorPlugins() {
        const { editor, type } = this;
        const pasteLocalhost = new Plugin({
            key: new PluginKey("pasteLocalhostLink"),
            props: {
                handlePaste: (view, _event, slice) => {
                    if (view.state.selection.empty) return false;
                    const text = slice.content.textBetween(
                        0,
                        slice.content.size,
                    );
                    if (!PASTED_LOCALHOST.test(text)) return false;
                    const href = normalizeLinkUrl(text);
                    return (
                        href !== null && editor.commands.setMark(type, { href })
                    );
                },
            },
        });
        return [pasteLocalhost, ...(this.parent?.() ?? [])];
    },
});
