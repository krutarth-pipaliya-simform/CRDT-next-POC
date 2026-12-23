"use client";

import { useId, useState, type ChangeEvent } from "react";

import { DOCUMENT_TITLE_MAX } from "@/schemas/document";

import { normalizeTitle } from "../lib/document-title";

export interface DocumentTitleProps {
    /** The current title; it also changes when a teammate renames. */
    title: string;
    onTitleChange: (title: string) => void;
    disabled?: boolean;
}

/**
 * The title field. While it is being typed in it shows a draft, so it can
 * hold a trailing space or be empty for a moment. A document always has a
 * title: emptying the field keeps the one it had when editing began, and
 * leaving it empty puts that one back.
 */
export function DocumentTitle({
    title,
    onTitleChange,
    disabled = false,
}: DocumentTitleProps) {
    const hintId = useId();
    const [draft, setDraft] = useState(title);
    const [shownTitle, setShownTitle] = useState(title);
    // The title this field last asked for: `title` turning into it is our own
    // edit coming back, not a teammate's.
    const [requested, setRequested] = useState(title);
    const [fallback, setFallback] = useState(title);

    if (shownTitle !== title) {
        setShownTitle(title);
        if (title !== requested) {
            setDraft(title);
            setRequested(title);
            setFallback(title);
        }
    }

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
        const next = normalizeTitle(e.target.value) ?? fallback;
        setDraft(e.target.value);
        setRequested(next);
        onTitleChange(next);
    };

    const isEmpty = !disabled && draft.trim() === "";
    const isFull = !disabled && draft.length >= DOCUMENT_TITLE_MAX;
    const hint = isEmpty
        ? `A document needs a title. Leave this empty to keep “${fallback}”.`
        : isFull
          ? `Titles can be up to ${DOCUMENT_TITLE_MAX} characters.`
          : null;

    return (
        <>
            <input
                type="text"
                value={disabled ? title : draft}
                onChange={handleChange}
                onFocus={() => setFallback(title)}
                onBlur={() => setDraft(title)}
                disabled={disabled}
                maxLength={DOCUMENT_TITLE_MAX}
                placeholder="Untitled document"
                aria-label="Document title"
                aria-describedby={hint ? hintId : undefined}
                className="paddock-heavy w-full min-w-0 border-0 border-b-2 border-transparent bg-transparent py-1 text-[clamp(1.5rem,4vw,2rem)] text-paddock-ink transition-colors duration-150 placeholder:text-paddock-subtle hover:border-paddock-rule focus:border-paddock-ink disabled:cursor-not-allowed disabled:hover:border-transparent"
            />
            {hint ? (
                <p
                    id={hintId}
                    aria-live="polite"
                    className="m-0 mt-1 text-[0.8125rem] text-paddock-subtle"
                >
                    {hint}
                </p>
            ) : null}
        </>
    );
}
