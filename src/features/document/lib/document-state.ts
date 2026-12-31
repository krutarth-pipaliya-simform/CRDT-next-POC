import * as Y from "yjs";

import { readDocumentTitle, writeDocumentTitle } from "./document-title";

/** Bytes as Prisma's `Bytes` columns take them. */
export type StateBytes = Uint8Array<ArrayBuffer>;

function applies(doc: Y.Doc, update: Uint8Array): boolean {
    try {
        Y.applyUpdate(doc, update);
        return true;
    } catch {
        return false;
    }
}

function encode(doc: Y.Doc): StateBytes {
    return new Uint8Array(Y.encodeStateAsUpdate(doc));
}

export type MergeResult =
    | {
          ok: true;
          content: StateBytes;
          /** From the merged state; null if it was never renamed there. */
          title: string | null;
      }
    /** Which side does not decode as a Yjs update. */
    | { ok: false; unreadable: "incoming" | "stored" };

/**
 * The stored document state with a client's state merged in.
 *
 * Both sides descend from the same history, so a merge adds only what the
 * other lacks: nothing is duplicated, and text either side deleted stays
 * deleted. A client that missed a teammate's edits therefore cannot remove
 * them by saving. An empty column counts as no content.
 */
export function mergeDocumentState(
    stored: Uint8Array | null,
    incoming: Uint8Array,
): MergeResult {
    const doc = new Y.Doc();
    try {
        if (!applies(doc, incoming)) {
            return { ok: false, unreadable: "incoming" };
        }
        if (stored?.length && !applies(doc, stored)) {
            return { ok: false, unreadable: "stored" };
        }
        return {
            ok: true,
            content: encode(doc),
            title: readDocumentTitle(doc),
        };
    } finally {
        doc.destroy();
    }
}

/**
 * The stored state renamed, so that the next autosave (which takes the title
 * from the state) keeps the new title. Null leaves the column alone: there is
 * no state yet, or it is unreadable.
 */
export function renameDocumentState(
    stored: Uint8Array | null,
    title: string,
): StateBytes | null {
    if (!stored?.length) return null;
    const doc = new Y.Doc();
    try {
        if (!applies(doc, stored)) return null;
        writeDocumentTitle(doc, title);
        return encode(doc);
    } finally {
        doc.destroy();
    }
}
