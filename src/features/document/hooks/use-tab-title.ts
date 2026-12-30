import { useEffect, useRef } from "react";

/**
 * Keeps a live rename in the browser tab. The server renders "<title> · …";
 * only the title in front changes here.
 */
export function useTabTitle(title: string): void {
    const shownRef = useRef(title);
    useEffect(() => {
        const shown = shownRef.current;
        if (shown === title) return;
        shownRef.current = title;
        if (document.title.startsWith(shown)) {
            document.title = title + document.title.slice(shown.length);
        }
    }, [title]);
}
