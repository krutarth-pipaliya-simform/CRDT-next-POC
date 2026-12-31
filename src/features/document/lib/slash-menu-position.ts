/** The menu's widest and tallest size (`w-72`, `max-h-80` in SlashMenuList). */
export const SLASH_MENU_WIDTH = 288;
export const SLASH_MENU_MAX_HEIGHT = 320;
/** Space between the menu and the line it belongs to. */
const GAP = 5;
/** Space kept between the menu and the edge of the screen. */
const MARGIN = 8;

export interface SlashMenuPlacement {
    side: "above" | "below";
    left: number;
    /** The menu's edge nearest the caret: its top when below, bottom when above. */
    edge: number;
    maxHeight: number;
}

/**
 * Where the menu goes, in viewport coordinates: under the caret, or over it
 * when it does not fit below and there is more room above. `viewport` is the
 * part of the page that can be seen, which an on-screen keyboard shrinks.
 */
export function placeSlashMenu(
    caret: { left: number; top: number; bottom: number },
    viewport: { top: number; width: number; height: number },
): SlashMenuPlacement {
    const roomBelow =
        viewport.top + viewport.height - caret.bottom - GAP - MARGIN;
    const roomAbove = caret.top - viewport.top - GAP - MARGIN;
    const isBelow =
        roomBelow >= SLASH_MENU_MAX_HEIGHT || roomBelow >= roomAbove;

    return {
        side: isBelow ? "below" : "above",
        left: Math.max(
            MARGIN,
            Math.min(caret.left, viewport.width - SLASH_MENU_WIDTH - MARGIN),
        ),
        edge: isBelow ? caret.bottom + GAP : caret.top - GAP,
        maxHeight: Math.max(
            0,
            Math.min(SLASH_MENU_MAX_HEIGHT, isBelow ? roomBelow : roomAbove),
        ),
    };
}
