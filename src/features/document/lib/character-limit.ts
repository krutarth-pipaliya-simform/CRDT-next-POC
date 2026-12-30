import CharacterCount from "@tiptap/extension-character-count";
import { Plugin } from "@tiptap/pm/state";
import { ySyncPluginKey } from "y-prosemirror";

export const DOCUMENT_CHARACTER_LIMIT = 100_000;

/**
 * Counts characters, and stops this person's typing and pasting at the limit.
 *
 * What comes out of the Y.Doc (the first render, other people's edits, undo
 * and redo) always passes: two people typing at once can go over the limit
 * together. An editor that refuses such a change shows less than the document
 * holds, and its next edit deletes the difference for everyone. For the same
 * reason the original's trimming of content that opens over the limit is off.
 */
export const CharacterLimit = CharacterCount.extend({
    addProseMirrorPlugins() {
        return (this.parent?.() ?? []).map(
            ({ spec }) =>
                new Plugin({
                    ...spec,
                    appendTransaction: undefined,
                    filterTransaction(transaction, state) {
                        if (transaction.getMeta(ySyncPluginKey)) return true;
                        return (
                            spec.filterTransaction?.call(
                                this,
                                transaction,
                                state,
                            ) ?? true
                        );
                    },
                }),
        );
    },
}).configure({ limit: DOCUMENT_CHARACTER_LIMIT });
