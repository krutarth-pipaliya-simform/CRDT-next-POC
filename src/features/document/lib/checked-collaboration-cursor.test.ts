/**
 * @jest-environment jsdom
 */
import Collaboration from "@tiptap/extension-collaboration";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

import { CheckedCollaborationCursor } from "./checked-collaboration-cursor";

const PEER = 7;
const user = { id: "gus", name: "Gus", color: "#112233" };
let editor: Editor;
let doc: Y.Doc;
let awareness: Awareness;

beforeEach(() => {
    doc = new Y.Doc();
    awareness = new Awareness(doc);
    editor = new Editor({
        element: document.body.appendChild(document.createElement("div")),
        extensions: [
            StarterKit.configure({ history: false }),
            Collaboration.configure({ document: doc }),
            CheckedCollaborationCursor.configure({
                provider: { awareness },
                user: { id: "ada", name: "Ada", color: "#445566" },
            }),
        ],
    });
    editor.commands.setContent(
        "<h1>Plan</h1><ul><li><p>one <b>bold</b></p></li><li><p>two</p></li></ul><p>gone</p><p>end</p>",
    );
});
afterEach(() => {
    editor.destroy();
    awareness.destroy();
    document.body.replaceChildren();
});

/** A teammate adds a line; true if this editor shows it. */
function showsTeammatesLine(text: string): boolean {
    const mate = new Y.Doc();
    Y.applyUpdate(mate, Y.encodeStateAsUpdate(doc));
    const line = new Y.XmlElement("paragraph");
    line.insert(0, [new Y.XmlText(text)]);
    mate.getXmlFragment("default").push([line]);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(mate), "remote");
    return editor.getText().includes(text);
}
const drawnCarets = () =>
    document.querySelectorAll(".collaboration-cursor__caret").length;

it.each([
    ["an empty cursor", { user, cursor: {} }],
    ["a cursor at nothing", { user, cursor: { anchor: {}, head: {} } }],
    ["a cursor that is text", { user, cursor: "x" }],
    ["an object for a name", { user: { ...user, name: {} }, cursor: {} }],
])("shows a teammate's edit despite %s", (_what, state) => {
    awareness.getStates().set(PEER, state);
    expect(showsTeammatesLine("TEAMMATE")).toBe(true);

    editor.commands.insertContentAt(1, "Z");
    expect(doc.getXmlFragment("default").toString()).toContain("TEAMMATE");
});

it("draws a valid cursor", () => {
    const at = { tname: "default" };
    awareness.getStates().set(PEER, { user, cursor: { anchor: at, head: at } });
    showsTeammatesLine("more");
    expect(drawnCarets()).toBe(1);
});

it("survives a well-formed cursor at any item of the document", () => {
    editor.commands.deleteRange({ from: 24, to: 28 });
    const clock = Y.getState(doc.store, doc.clientID);
    expect(clock).toBeGreaterThan(20);
    let drawn = 0;
    for (let i = 0; i <= clock; i++) {
        const id = { client: doc.clientID, clock: i };
        for (const at of [
            { item: id, assoc: 0 },
            { item: id, assoc: -1 },
            { type: id, assoc: 0 },
            { type: id, assoc: -1 },
        ]) {
            awareness
                .getStates()
                .set(PEER, { user, cursor: { anchor: at, head: at } });
            expect(showsTeammatesLine(`line ${i}`)).toBe(true);
            drawn += drawnCarets();
        }
    }
    expect(drawn).toBeGreaterThan(0);
});
