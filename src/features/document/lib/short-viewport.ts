/**
 * Below this height the bars that stick over the document (down to 209px)
 * leave no room for the line being typed, so they scroll away instead.
 */
const SHORT_VIEWPORT_PX = 320;

/** Set on `<html>`; the `short-viewport:` variant in `globals.css` reads it. */
const SHORT_VIEWPORT_ATTRIBUTE = "data-short-viewport";

/**
 * The visual viewport, because an on-screen keyboard shrinks only that one:
 * a `max-height` media query would not notice it.
 */
export function isShortViewport(): boolean {
    const height = window.visualViewport?.height ?? window.innerHeight;
    return height < SHORT_VIEWPORT_PX;
}

/** Keeps the attribute current until the returned cleanup runs. */
export function trackShortViewport(): () => void {
    const root = window.document.documentElement;
    const target = window.visualViewport ?? window;
    const update = () =>
        root.toggleAttribute(SHORT_VIEWPORT_ATTRIBUTE, isShortViewport());

    update();
    target.addEventListener("resize", update);
    return () => {
        target.removeEventListener("resize", update);
        root.removeAttribute(SHORT_VIEWPORT_ATTRIBUTE);
    };
}

/**
 * ProseMirror's `scrollThreshold` / `scrollMargin`. `top` is a getter because
 * ProseMirror reads it on every scroll, and the height can change meanwhile.
 */
export function caretScrollRoom(side: number) {
    return {
        get top() {
            return isShortViewport() ? 24 : 215;
        },
        right: side,
        bottom: 24,
        left: side,
    };
}
