import { useEffect, useRef } from "react";

/** As `document.title` reads back: it never gives two spaces in a row. */
const asRead = (title: string) => title.replace(/[\t\n\f\r ]+/g, " ").trim();

/**
 * Keeps a live rename in the browser tab. The server renders "<title> · …";
 * only the title in front changes here.
 */
export function useTabTitle(title: string): void {
    const shownRef = useRef(title);
    useEffect(() => {
        const shown = asRead(shownRef.current);
        if (shownRef.current === title) return;
        shownRef.current = title;
        if (document.title.startsWith(shown)) {
            document.title = title + document.title.slice(shown.length);
        }
    }, [title]);
}
