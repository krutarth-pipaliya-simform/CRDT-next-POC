"use client";

import { useMemo } from "react";
import { useEditorState, type Editor } from "@tiptap/react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";

import { DOCUMENT_CHARACTER_LIMIT } from "../lib/character-limit";

const formatCount = (count: number) => count.toLocaleString("en-US");

export interface DocumentStatsProps {
    editor: Editor | null;
}

/** How long typing must pause before the document is recounted. */
const RECOUNT_DELAY_MS = 300;

/**
 * Word and character counts. Counting walks the whole document, so it waits
 * for a pause in typing instead of running on every keystroke, and only this
 * line re-renders when it does. It is not a live region on purpose: a screen
 * reader would announce the counts at every pause.
 */
export function DocumentStats({ editor }: DocumentStatsProps) {
    const doc = useEditorState({
        editor,
        selector: ({ editor: current }) => current?.state.doc ?? null,
        // Documents are immutable: a new reference is a change.
        equalityFn: (a, b) => a === b,
    });
    const settledDoc = useDebouncedValue(doc, RECOUNT_DELAY_MS);

    const { words, characters } = useMemo(() => {
        const counter = editor?.storage.characterCount;
        if (!counter || !settledDoc) return { words: 0, characters: 0 };
        return {
            words: counter.words({ node: settledDoc }),
            characters: counter.characters({ node: settledDoc }),
        };
    }, [editor, settledDoc]);

    return (
        <span className="paddock-mono text-xs">
            {formatCount(words)} words · {formatCount(characters)} characters
            {characters >= DOCUMENT_CHARACTER_LIMIT &&
                ` · Limit of ${formatCount(DOCUMENT_CHARACTER_LIMIT)} characters reached`}
        </span>
    );
}
