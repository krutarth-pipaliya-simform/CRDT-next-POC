/**
 * Below this height the bars that stick over the document (down to 209px)
 * leave no room for the line being typed, so they scroll away instead.
 */
const SHORT_VIEWPORT_PX = 320;

/**
 * Height at which they stick again. The gap keeps a pinch or a collapsing URL
 * bar that hovers around the limit from flipping them back and forth.
 */
const ROOMY_VIEWPORT_PX = 352;

/** Set on `<html>`; the `short-viewport:` variant in `globals.css` reads it. */
const SHORT_VIEWPORT_ATTRIBUTE = "data-short-viewport";

/** What the bars are doing now, so the caret room always matches them. */
function isShortViewport(): boolean {
    return window.document.documentElement.hasAttribute(
        SHORT_VIEWPORT_ATTRIBUTE,
    );
}

/**
 * The visual viewport, because an on-screen keyboard shrinks only that one:
 * a `max-height` media query would not notice it.
 */
function visibleHeight(): number {
    return window.visualViewport?.height ?? window.innerHeight;
}

/** Keeps the attribute current until the returned cleanup runs. */
export function trackShortViewport(): () => void {
    const root = window.document.documentElement;
    const target = window.visualViewport ?? window;
    const update = () =>
        root.toggleAttribute(
            SHORT_VIEWPORT_ATTRIBUTE,
            visibleHeight() <
                (isShortViewport() ? ROOMY_VIEWPORT_PX : SHORT_VIEWPORT_PX),
        );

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
