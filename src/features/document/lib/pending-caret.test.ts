/**
 * @jest-environment jsdom
 */
import Collaboration from "@tiptap/extension-collaboration";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
    applyAwarenessUpdate,
    Awareness,
    encodeAwarenessUpdate,
} from "y-protocols/awareness";
import type { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import { reportError } from "@/lib/report-error";

import { CheckedCollaborationCursor } from "./checked-collaboration-cursor";
import { PendingCaret } from "./pending-caret";

jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

const USER = { id: "ada", name: "Someone", color: "#112233" };

/** Bob's editor on the lines "Ada:" and "Bob:", with Ada in the same room. */
function openBob({ syncHandler = true } = {}) {
    const adaDoc = new Y.Doc();
    const lines = adaDoc.getXmlFragment("default");
    const texts = ["Ada:", "Bob:"].map((text) => {
        const line = new Y.XmlElement("paragraph");
        const content = new Y.XmlText(text);
        line.insert(0, [content]);
        lines.push([line]);
        return content;
    });
    const adaAwareness = new Awareness(adaDoc);

    const doc = new Y.Doc();
    const receive = () =>
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(adaDoc), "remote");
    receive();
    const provider = {
        awareness: new Awareness(doc),
        // What y-websocket runs when an edit arrives.
        messageHandlers: syncHandler ? [receive] : undefined,
    } as unknown as WebsocketProvider;

    const editor = new Editor({
        element: document.body.appendChild(document.createElement("div")),
        extensions: [
            StarterKit.configure({ history: false }),
            Collaboration.configure({ document: doc }),
            CheckedCollaborationCursor.configure({ provider, user: USER }),
            PendingCaret.configure({ provider }),
        ],
    });
    editor.view.focus();
    jest.runOnlyPendingTimers();

    return {
        editor,
        provider,
        receive,
        caretLine: () => editor.state.selection.$head.index(0),
        /** As the browser does it: the caret now, `selectionchange` later. */
        clickSecondLine() {
            const line = editor.view.dom.querySelectorAll("p")[1];
            document.getSelection()?.collapse(line.firstChild, 4);
        },
        adaTypes() {
            texts[0].insert(4, " hello");
            (provider.messageHandlers[0] as () => void)();
        },
        adaMovesHerCursor() {
            const at = Y.createRelativePositionFromTypeIndex(texts[0], 2);
            adaAwareness.setLocalState({
                user: USER,
                cursor: { anchor: at, head: at },
            });
            applyAwarenessUpdate(
                provider.awareness,
                encodeAwarenessUpdate(adaAwareness, [adaDoc.clientID]),
                "remote",
            );
            jest.runOnlyPendingTimers();
        },
    };
}

/** Holds the event back, so only what is under test can read the caret. */
const holdBack = (event: Event) => event.stopImmediatePropagation();

let bob: ReturnType<typeof openBob>;

beforeEach(() => {
    jest.useFakeTimers();
    document.addEventListener("selectionchange", holdBack, true);
    bob = openBob();
});
afterEach(() => {
    // y-prosemirror shares one redraw timer between editors; let it finish.
    jest.runOnlyPendingTimers();
    bob.editor.destroy();
    document.removeEventListener("selectionchange", holdBack, true);
    document.body.replaceChildren();
    jest.useRealTimers();
});

it("keeps a new caret when a colleague's cursor moves", () => {
    expect(bob.caretLine()).toBe(0);
    bob.clickSecondLine();
    bob.adaMovesHerCursor();
    expect(bob.editor.view.dom.textContent).toContain("Someone");
    expect(bob.caretLine()).toBe(1);
});

it("keeps a new caret when a colleague types", () => {
    bob.clickSecondLine();
    bob.adaTypes();
    expect(bob.editor.getText()).toContain("Ada: hello");
    expect(bob.caretLine()).toBe(1);

    // The next words go where the user clicked.
    bob.editor.commands.insertContent(" hi");
    expect(bob.editor.getText()).toContain("Bob: hi");
});

it("still shows a colleague's edits if the caret cannot be read", () => {
    // As after an upgrade that drops ProseMirror's internal function.
    Object.assign(
        (bob.editor.view as unknown as { domObserver: object }).domObserver,
        { flush: undefined },
    );
    bob.adaTypes();
    bob.adaMovesHerCursor();
    expect(bob.editor.getText()).toContain("Ada: hello");
    expect(bob.editor.view.dom.textContent).toContain("Someone");
    expect(reportError).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(TypeError),
        { throttleKey: "pending-caret" },
    );
});

it("opens the editor if the provider has no handler to hook into", () => {
    bob.editor.destroy();
    bob = openBob({ syncHandler: false });
    expect(bob.editor.getText()).toContain("Bob:");
});

it("leaves the provider as it was when the editor closes", () => {
    bob.editor.destroy();
    expect(bob.provider.messageHandlers[0]).toBe(bob.receive);
});
