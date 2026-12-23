/** @jest-environment jsdom */
import { caretScrollRoom, trackShortViewport } from "./short-viewport";

const viewport = Object.assign(new EventTarget(), { height: 800 });

function resizeTo(height: number) {
    viewport.height = height;
    viewport.dispatchEvent(new Event("resize"));
}

const isFlagged = () =>
    document.documentElement.hasAttribute("data-short-viewport");

beforeEach(() => {
    viewport.height = 800;
    Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: viewport,
    });
});

let stop: () => void;

beforeEach(() => {
    stop = trackShortViewport();
});
afterEach(() => stop());

describe("caretScrollRoom", () => {
    it("clears the sticky bars on a normal screen", () => {
        expect(caretScrollRoom(5)).toEqual({
            top: 215,
            right: 5,
            bottom: 24,
            left: 5,
        });
    });

    it("follows the height of a viewport that shrinks and grows back", () => {
        const room = caretScrollRoom(0);

        resizeTo(240);
        expect(room.top).toBe(24);
        resizeTo(800);
        expect(room.top).toBe(215);
    });

    it("always leaves room for a line between the two margins", () => {
        const room = caretScrollRoom(0);

        for (let height = 800; height >= 100; height -= 1) {
            resizeTo(height);
            expect(height - room.top - room.bottom).toBeGreaterThan(50);
        }
    });
});

describe("trackShortViewport", () => {
    it("flags the page only while the viewport is short", () => {
        expect(isFlagged()).toBe(false);
        resizeTo(319);
        expect(isFlagged()).toBe(true);
        resizeTo(352);
        expect(isFlagged()).toBe(false);
    });

    it("does not flip while the height hovers around the limit", () => {
        resizeTo(330);
        expect(isFlagged()).toBe(false);
        resizeTo(319);
        resizeTo(330);
        expect(isFlagged()).toBe(true);
    });

    it("flags a page that opens on a short viewport", () => {
        stop();
        viewport.height = 240;
        stop = trackShortViewport();
        expect(isFlagged()).toBe(true);
    });

    it("clears the flag and stops listening on cleanup", () => {
        resizeTo(240);
        stop();
        expect(isFlagged()).toBe(false);
        resizeTo(200);
        expect(isFlagged()).toBe(false);
    });
});
