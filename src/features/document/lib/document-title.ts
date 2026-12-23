import type * as Y from "yjs";

import { DOCUMENT_TITLE_MAX } from "@/schemas/document";

/** Root map of a document's Y.Doc, next to the editor's "default" fragment. */
const META_KEY = "meta";
const TITLE_KEY = "title";

export function documentMeta(doc: Y.Doc): Y.Map<unknown> {
    return doc.getMap(META_KEY);
}

/** A title as it is stored: trimmed and within the limit; null if empty. */
export function normalizeTitle(value: unknown): string | null {
    if (typeof value !== "string") return null;
    // Any peer can write the map, and PostgreSQL refuses a NUL in text.
    const clean = value.replaceAll("\0", "").trim();
    return clean.slice(0, DOCUMENT_TITLE_MAX).trimEnd() || null;
}

/**
 * The title the document itself carries, or null if nobody has renamed it
 * since titles moved into the Y.Doc: `Document.title` is the title then.
 * Never seed the map from `Document.title`; two clients seeding at once, or
 * one seeding from a stale page, would overwrite a real rename.
 */
export function readDocumentTitle(doc: Y.Doc): string | null {
    return normalizeTitle(documentMeta(doc).get(TITLE_KEY));
}

export function writeDocumentTitle(doc: Y.Doc, title: string): void {
    documentMeta(doc).set(TITLE_KEY, title);
}
