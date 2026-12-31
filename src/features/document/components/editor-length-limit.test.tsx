/**
 * @jest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import * as Y from "yjs";

import { useDocumentCollab } from "../hooks/use-document-collab";
import { CollaborativeEditor } from "./editor";

jest.mock("../hooks/use-document-collab", () => ({
    useDocumentCollab: jest.fn(),
}));
jest.mock("../actions/upload-document-image", () => ({
    uploadDocumentImageAction: jest.fn(),
}));
jest.mock("../actions/discard-document-image", () => ({
    discardDocumentImageAction: jest.fn(),
}));

const LIMIT = 100_000;

function addParagraphs(doc: Y.Doc, texts: string[]) {
    const content = doc.getXmlFragment("default");
    content.insert(
        content.length,
        texts.map((text) => {
            const paragraph = new Y.XmlElement("paragraph");
            paragraph.insert(0, [new Y.XmlText(text)]);
            return paragraph;
        }),
    );
}

function docWith(...texts: string[]) {
    const doc = new Y.Doc();
    addParagraphs(doc, texts);
    return doc;
}

const textOf = (doc: Y.Doc) =>
    doc
        .getXmlFragment("default")
        .toString()
        .replace(/<[^>]*>/g, "");
const shownIn = (editor: Editor) => editor.state.doc.textContent;

/** "aaxxxxb" as "aa[4]b", so a failure does not print 100,000 letters. */
const brief = (text: string) => text.replace(/x+/g, (x) => `[${x.length}]`);

/** Sends each document what the other has and it lacks. */
async function sync(a: Y.Doc, b: Y.Doc) {
    const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    await act(async () => {
        Y.applyUpdate(b, fromA);
        Y.applyUpdate(a, fromB);
    });
}

async function open(ydoc: Y.Doc): Promise<Editor> {
    jest.mocked(useDocumentCollab).mockReturnValue({
        ydoc,
        provider: null,
        saveState: "saved",
        saveError: null,
        lastSavedAt: null,
        collaborators: [],
        connectionStatus: "disconnected",
        title: "Plan",
        setTitle: jest.fn(),
        saveNow: jest.fn(),
        isReadOnly: false,
        readOnlyReason: null,
        isSignedOut: false,
        takeOverEditing: jest.fn(),
    });
    const { container } = render(
        <CollaborativeEditor
            document={{
                id: "d1",
                title: "Plan",
                workspaceId: "w1",
                createdAt: new Date(0),
                updatedAt: new Date(0),
            }}
            workspaceId="w1"
            currentUser={{ id: "u1", name: "Ada" }}
            collabTicket={null}
            canEdit
        />,
    );
    // The editor is created, and then filled from the Y.Doc, in timers.
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
    });
    const dom = container.querySelector<HTMLElement & { editor?: Editor }>(
        ".ProseMirror",
    );
    if (!dom?.editor) throw new Error("No editor");
    return dom.editor;
}

const type = (editor: Editor, text: string, at = 1) =>
    act(() => editor.view.dispatch(editor.state.tr.insertText(text, at)));

beforeAll(() => {
    // Tiptap scrolls to the caret after undo; jsdom has no layout.
    Range.prototype.getClientRects = () => document.body.getClientRects();
    Range.prototype.getBoundingClientRect = () =>
        document.body.getBoundingClientRect();
});

it("shows a document over the limit in full and keeps it when someone types", async () => {
    const doc = docWith("START", "x".repeat(LIMIT), "END");
    const editor = await open(doc);
    expect(brief(shownIn(editor))).toBe(`START[${LIMIT}]END`);

    type(editor, "Z");
    expect(brief(textOf(doc))).toBe(`START[${LIMIT}]END`);
    expect(brief(shownIn(editor))).toBe(`START[${LIMIT}]END`);
    const counter = await screen.findByText(/100,008 characters/);
    expect(counter).toHaveTextContent("Limit of 100,000 characters reached");
    // Announced at every pause in typing otherwise.
    expect(counter.closest("[aria-live], [role=status], [role=alert]")).toBe(
        null,
    );
});

it("keeps both people's words when together they pass the limit", async () => {
    const mine = docWith("mine", "x".repeat(LIMIT - 10));
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
    const me = await open(mine);
    const them = await open(theirs);

    // Each of them stays under the limit on their own screen.
    type(me, "AAAA");
    type(them, "BBBB", them.state.doc.content.size - 1);
    await sync(mine, theirs);

    const all = `AAAAmine[${LIMIT - 10}]BBBB`;
    expect(brief(shownIn(me))).toBe(all);
    expect(brief(shownIn(them))).toBe(all);

    act(() => me.view.dispatch(me.state.tr.delete(1, 2)));
    await sync(mine, theirs);
    expect(brief(textOf(mine))).toBe(all.slice(1));
    expect(brief(textOf(theirs))).toBe(all.slice(1));
    expect(brief(shownIn(them))).toBe(all.slice(1));
});

it("shows what others add to a document that is already over the limit", async () => {
    const mine = docWith("x".repeat(LIMIT + 5));
    const editor = await open(mine);
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
    addParagraphs(theirs, ["theirs"]);
    await sync(mine, theirs);
    expect(editor.state.doc.lastChild?.textContent).toBe("theirs");
});

it("lets a person over the limit delete, format, undo and redo", async () => {
    const doc = docWith("word", "x".repeat(LIMIT));
    const editor = await open(doc);

    act(() => {
        editor.chain().setTextSelection({ from: 1, to: 5 }).toggleBold().run();
    });
    expect(brief(doc.getXmlFragment("default").toString())).toContain(
        "<bold>word</bold>",
    );

    act(() => {
        editor.commands.deleteRange({ from: 1, to: 3 });
    });
    expect(textOf(doc)).toHaveLength(LIMIT + 2);

    // Both ran within one undo step.
    act(() => {
        editor.commands.undo();
    });
    expect(textOf(doc)).toHaveLength(LIMIT + 4);
    expect(editor.state.doc.firstChild?.textContent).toBe("word");

    act(() => {
        editor.commands.redo();
    });
    expect(textOf(doc)).toHaveLength(LIMIT + 2);
    expect(editor.state.doc.firstChild?.textContent).toBe("rd");
});

it("still stops local typing and cuts a paste at the limit", async () => {
    const doc = docWith("x".repeat(LIMIT - 2));
    const editor = await open(doc);
    type(editor, "abc");
    expect(brief(textOf(doc))).toBe(`[${LIMIT - 2}]`);

    act(() =>
        editor.view.dispatch(
            editor.state.tr.insertText("abcdef", 1).setMeta("paste", true),
        ),
    );
    expect(brief(textOf(doc))).toBe(`ab[${LIMIT - 2}]`);
});
