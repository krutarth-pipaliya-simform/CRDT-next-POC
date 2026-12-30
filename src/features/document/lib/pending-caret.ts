import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { WebsocketProvider } from "y-websocket";

import { reportError } from "@/lib/report-error";

/** Position of a sync message's handler in the provider's list. */
const SYNC_MESSAGE = 0;
type SyncHandler = WebsocketProvider["messageHandlers"][number];

/**
 * Has the editor take over a caret the browser moved but has not announced.
 * This is what ProseMirror itself runs on `selectionchange`; its types leave
 * the observer out. If an upgrade removes it, only the caret is at risk: a
 * failure here must never keep a colleague's edit from being applied.
 */
function readCaret(view: EditorView): void {
    if (view.isDestroyed || !view.hasFocus()) return;
    try {
        (
            view as EditorView & { domObserver: { flush: () => void } }
        ).domObserver.flush();
    } catch (error) {
        reportError("[editor] could not read the caret", error, {
            throttleKey: "pending-caret",
        });
    }
}

/**
 * Keeps the caret where the user just put it when a colleague's change
 * arrives. The browser moves the caret on a click or an arrow key at once but
 * reports it a moment later. An edit or cursor from someone else that is
 * drawn in between would put the caret back where it was, and the next words
 * would go there. So the caret is read before either is applied.
 */
export const PendingCaret = Extension.create<{
    provider: WebsocketProvider | null;
}>({
    name: "pendingCaret",
    // Before CheckedCollaborationCursor (999), whose redraw this has to precede.
    priority: 1000,

    addOptions() {
        return { provider: null };
    },

    addProseMirrorPlugins() {
        const { provider } = this.options;
        if (!provider) return [];

        return [
            new Plugin({
                key: new PluginKey("pendingCaret"),
                view: (view) => {
                    const { awareness, messageHandlers } = provider;

                    // The cursor plugin redraws in a timer it starts on this
                    // same event; ours is started first, so it runs first.
                    const beforeCursors = () => {
                        setTimeout(() => readCaret(view), 0);
                    };
                    awareness.on("change", beforeCursors);

                    // Not in a Yjs event: by then the edit is being applied.
                    const applySync: SyncHandler | undefined =
                        messageHandlers?.[SYNC_MESSAGE];
                    const readThenApply: SyncHandler = (...args) => {
                        readCaret(view);
                        applySync?.(...args);
                    };
                    if (applySync !== undefined) {
                        messageHandlers[SYNC_MESSAGE] = readThenApply;
                    }

                    return {
                        destroy: () => {
                            awareness.off("change", beforeCursors);
                            if (
                                applySync !== undefined &&
                                messageHandlers[SYNC_MESSAGE] === readThenApply
                            ) {
                                messageHandlers[SYNC_MESSAGE] = applySync;
                            }
                        },
                    };
                },
            }),
        ];
    },
});
