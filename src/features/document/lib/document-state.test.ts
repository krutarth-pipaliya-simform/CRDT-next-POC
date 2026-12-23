import * as Y from "yjs";

import { mergeDocumentState, renameDocumentState } from "./document-state";
import { readDocumentTitle, writeDocumentTitle } from "./document-title";

function open(state?: Uint8Array): Y.Doc {
    const doc = new Y.Doc();
    if (state) Y.applyUpdate(doc, state);
    return doc;
}
const body = (doc: Y.Doc) => doc.getText("default");
const textOf = (state: Uint8Array) => body(open(state)).toString();

function merge(stored: Uint8Array | null, incoming: Uint8Array) {
    const result = mergeDocumentState(stored, incoming);
    if (!result.ok) throw new Error(`unreadable: ${result.unreadable}`);
    return result;
}

describe("mergeDocumentState", () => {
    it("keeps a teammate's saved text when a stale client saves", () => {
        const base = open();
        body(base).insert(0, "Base");
        const start = Y.encodeStateAsUpdate(base);

        const ben = open(start);
        body(ben).insert(4, " BEN");
        const stale = open(start);
        body(stale).insert(0, "ADA ");

        const { content } = merge(
            Y.encodeStateAsUpdate(ben),
            Y.encodeStateAsUpdate(stale),
        );
        expect(textOf(content)).toBe("ADA Base BEN");
    });

    it("keeps deletions deleted, whichever side made them", () => {
        const base = open();
        body(base).insert(0, "keep drop");
        const before = Y.encodeStateAsUpdate(base);
        const editor = open(before);
        body(editor).delete(4, 5);
        const after = Y.encodeStateAsUpdate(editor);

        expect(textOf(merge(before, after).content)).toBe("keep");
        expect(textOf(merge(after, before).content)).toBe("keep");
    });

    it("does not duplicate content when the same state is saved again", () => {
        const doc = open();
        body(doc).insert(0, "once");
        const state = Y.encodeStateAsUpdate(doc);
        const again = merge(merge(state, state).content, state).content;
        expect(textOf(again)).toBe("once");
        expect(again.byteLength).toBe(state.byteLength);
    });

    it("treats missing and empty stored content as no content", () => {
        const doc = open();
        body(doc).insert(0, "first");
        const state = Y.encodeStateAsUpdate(doc);
        expect(textOf(merge(null, state).content)).toBe("first");
        expect(textOf(merge(new Uint8Array(), state).content)).toBe("first");
    });

    it("refuses bytes that are not a Yjs update, and says which side", () => {
        const good = Y.encodeStateAsUpdate(open());
        const doc = open();
        body(doc).insert(0, "a longer text to cut in half");
        const cut = Y.encodeStateAsUpdate(doc).slice(0, 12);

        for (const bad of [
            Buffer.from("<p>legacy</p>"),
            cut,
            Buffer.from([]),
        ]) {
            expect(mergeDocumentState(good, bad)).toEqual({
                ok: false,
                unreadable: "incoming",
            });
        }
        expect(mergeDocumentState(Buffer.from("<p>legacy</p>"), good)).toEqual({
            ok: false,
            unreadable: "stored",
        });
    });

    it("keeps a rename when a client that missed it saves", () => {
        const base = open();
        body(base).insert(0, "x");
        const start = Y.encodeStateAsUpdate(base);
        expect(merge(null, start).title).toBeNull();

        const renamer = open(start);
        writeDocumentTitle(renamer, "Renamed");
        const stale = open(start);
        body(stale).insert(1, "y");
        expect(
            merge(Y.encodeStateAsUpdate(renamer), Y.encodeStateAsUpdate(stale))
                .title,
        ).toBe("Renamed");
    });
});

describe("readDocumentTitle", () => {
    it("cleans up whatever a peer wrote", () => {
        const doc = open();
        const title = (value: unknown) => {
            doc.getMap("meta").set("title", value);
            return readDocumentTitle(doc);
        };
        expect(title("  A\0B  ")).toBe("AB");
        expect(title("x".repeat(400))).toBe("x".repeat(100));
        expect(title("   ")).toBeNull();
        expect(title(42)).toBeNull();
    });
});

describe("renameDocumentState", () => {
    it("renames the state without touching the text", () => {
        const doc = open();
        body(doc).insert(0, "text");
        writeDocumentTitle(doc, "Old");
        const renamed = renameDocumentState(Y.encodeStateAsUpdate(doc), "New");
        expect(textOf(renamed!)).toBe("text");
        // The old title in a client's autosave does not come back.
        expect(merge(renamed, Y.encodeStateAsUpdate(doc)).title).toBe("New");
    });

    it("leaves missing or unreadable content alone", () => {
        expect(renameDocumentState(null, "New")).toBeNull();
        expect(
            renameDocumentState(Buffer.from("<p>old</p>"), "New"),
        ).toBeNull();
    });
});
