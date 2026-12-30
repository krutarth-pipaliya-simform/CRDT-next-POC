"use client";

import {
    useEffect,
    useRef,
    type MouseEvent,
    type RefObject,
    type SyntheticEvent,
} from "react";

import { useScrollLock } from "@/hooks/use-scroll-lock";

export interface ModalDialogBindings {
    ref: RefObject<HTMLDialogElement | null>;
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void;
    onClose: () => void;
    onMouseDownCapture: (event: MouseEvent<HTMLDialogElement>) => void;
    onMouseUpCapture: (event: MouseEvent<HTMLDialogElement>) => void;
    onClick: (event: MouseEvent<HTMLDialogElement>) => void;
}

/**
 * Drives a native `<dialog>` as a controlled modal.
 *
 * `showModal()` gives the hard parts for free: the rest of the page becomes
 * inert (so focus cannot leave), the dialog joins the top layer, and Escape
 * raises `cancel`. This hook adds what the element leaves out: the open state
 * stays owned by React, the page behind stops scrolling, a click on the
 * backdrop closes, and focus goes back to whatever opened the dialog.
 *
 * Spread the result onto the `<dialog>`.
 */
export function useModalDialog(
    open: boolean,
    onRequestClose: () => void,
): ModalDialogBindings {
    const ref = useRef<HTMLDialogElement>(null);
    const returnFocusTo = useRef<HTMLElement | null>(null);
    const openRef = useRef(open);
    // Whether the current press began or ended on the content.
    const touchedContent = useRef(false);

    useScrollLock(open);

    useEffect(() => {
        openRef.current = open;
        const dialog = ref.current;
        if (!dialog) return;

        if (open && !dialog.open) {
            returnFocusTo.current =
                document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null;
            dialog.showModal();
            // React handles `autoFocus` itself instead of writing the
            // attribute, so `showModal()` would land on the first focusable
            // control (usually the close button). A field marked
            // `data-autofocus` takes focus instead.
            const preferred = dialog.querySelector("[data-autofocus]");
            if (preferred instanceof HTMLElement) {
                preferred.focus();
            }
        }

        if (!open && dialog.open) {
            dialog.close();
        }
    }, [open]);

    return {
        ref,
        // Escape: keep React in charge of the state instead of letting the
        // element close itself behind React's back.
        onCancel: (event) => {
            event.preventDefault();
            onRequestClose();
        },
        // Fires for every close, including the browser's own (a second rapid
        // Escape). Restoring focus here covers all of them. `preventScroll`
        // matters when the dialog closed because an in-page link was chosen:
        // focusing the trigger must not scroll the page back to it.
        onClose: () => {
            returnFocusTo.current?.focus({ preventScroll: true });
            returnFocusTo.current = null;
            onRequestClose();
            // The owner kept it open (a save is running): the browser must not
            // hide it, or whatever it goes on to say is never seen.
            setTimeout(() => {
                const dialog = ref.current;
                if (openRef.current && dialog && !dialog.open) {
                    dialog.showModal();
                }
            });
        },
        // A drag between the content and the backdrop (selecting text, say)
        // also ends in a click on the dialog, their common ancestor, so note
        // where the press began and ended. Other buttons never click.
        onMouseDownCapture: (event) => {
            if (event.button !== 0) return;
            touchedContent.current = event.target !== event.currentTarget;
        },
        onMouseUpCapture: (event) => {
            if (event.button !== 0) return;
            touchedContent.current ||= event.target !== event.currentTarget;
        },
        // The backdrop is part of the <dialog> box, so a click whose target is
        // the dialog itself landed outside the content. The second half of a
        // double click (`detail` 2) belongs to the button that opened it.
        onClick: (event) => {
            if (
                event.target === event.currentTarget &&
                event.detail < 2 &&
                !touchedContent.current
            ) {
                onRequestClose();
            }
        },
    };
}
