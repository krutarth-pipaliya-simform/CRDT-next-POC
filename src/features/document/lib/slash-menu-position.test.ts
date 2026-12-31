import {
    placeSlashMenu,
    SLASH_MENU_MAX_HEIGHT,
    SLASH_MENU_WIDTH,
} from "@/features/document/lib/slash-menu-position";

const desktop = { top: 0, width: 1440, height: 900 };
const caretAt = (top: number, left = 300) => ({ left, top, bottom: top + 24 });

describe("placeSlashMenu", () => {
    it("opens under the caret when it fits", () => {
        expect(placeSlashMenu(caretAt(200), desktop)).toEqual({
            side: "below",
            left: 300,
            edge: 229,
            maxHeight: SLASH_MENU_MAX_HEIGHT,
        });
    });

    it("opens above near the bottom, wholly on screen", () => {
        const placed = placeSlashMenu(caretAt(850), desktop);
        expect(placed.side).toBe("above");
        expect(placed.edge).toBeLessThan(850);
        expect(placed.edge - placed.maxHeight).toBeGreaterThanOrEqual(0);
    });

    it("shrinks to the larger side when neither fits (on-screen keyboard)", () => {
        const viewport = { top: 100, width: 390, height: 400 };
        const placed = placeSlashMenu(caretAt(280), viewport);
        expect(placed.side).toBe("below");
        expect(placed.maxHeight).toBeLessThan(SLASH_MENU_MAX_HEIGHT);
        expect(placed.edge + placed.maxHeight).toBeLessThanOrEqual(500);
    });

    it("stays inside the left and right edges", () => {
        const phone = { top: 0, width: 390, height: 844 };
        const right = placeSlashMenu(caretAt(100, 370), phone);
        expect(right.left + SLASH_MENU_WIDTH).toBeLessThanOrEqual(390);
        expect(
            placeSlashMenu(caretAt(100, -20), phone).left,
        ).toBeGreaterThanOrEqual(0);
    });
});
