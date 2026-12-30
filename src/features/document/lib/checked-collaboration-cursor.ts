import CollaborationCursor from "@tiptap/extension-collaboration-cursor";
import { yCursorPlugin } from "y-prosemirror";

import { documentAwarenessSchema } from "@/schemas/awareness";

/**
 * `CollaborationCursor` that skips every peer whose awareness does not parse.
 * The cursor plugin draws while an edit is being applied: one malformed
 * cursor made it throw there, the edit was not shown, and the next keystroke
 * then deleted it for everyone.
 */
export const CheckedCollaborationCursor = CollaborationCursor.extend({
    addProseMirrorPlugins() {
        const { provider, user, render, selectionRender } = this.options;
        provider.awareness.setLocalStateField("user", user);
        return [
            yCursorPlugin(provider.awareness, {
                awarenessStateFilter: (ownId, clientId, state) =>
                    ownId !== clientId &&
                    documentAwarenessSchema.safeParse(state).success,
                cursorBuilder: render,
                selectionBuilder: selectionRender,
            }),
        ];
    },
});
