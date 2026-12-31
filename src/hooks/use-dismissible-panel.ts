"use client";

import { useEffect, type RefObject } from "react";

import { useOutsideClick } from "./use-outside-click";

/**
 * Closes a small panel that hangs off a button (not a modal: those use
 * `useModalDialog`) on a press outside `containerRef`, or on Escape.
 *
 * Escape puts focus back on the trigger, because the focused item inside
 * disappears with the panel. It also works when nothing is focused: Safari
 * does not focus a clicked button. While focus is on another control, Escape
 * belongs to that control and the panel stays.
 */
export function useDismissiblePanel(
    containerRef: RefObject<HTMLElement | null>,
    triggerRef: RefObject<HTMLElement | null>,
    close: () => void,
    open: boolean,
): void {
    useOutsideClick(containerRef, close, open);

    useEffect(() => {
        if (!open) return;

        function handleKeyDown(event: KeyboardEvent) {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            const isOurs =
                event.target === document.body ||
                (event.target instanceof Node &&
                    containerRef.current?.contains(event.target));
            if (!isOurs) return;
            triggerRef.current?.focus({ preventScroll: true });
            close();
        }

        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [containerRef, triggerRef, close, open]);
}
