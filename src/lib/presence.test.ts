import {
    getPresenceSlot,
    getUserColor,
    PRESENCE_SLOT_COUNT,
    presenceVar,
} from "@/lib/presence";

describe("presence colour", () => {
    it("is stable for the same user id", () => {
        expect(getPresenceSlot("user-1")).toBe(getPresenceSlot("user-1"));
    });

    // Recorded from the original `hash |= 0` version. The large slot count shows
    // nearly the whole hash; most of these ids overflow 32 bits on the way.
    it.each([
        ["user-1", 1, 29317],
        ["cmb1x2y3z0000abcd1234efgh", 5, 103086],
        ["9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f", 0, 744382],
        ["ünïcode", 6, 349939],
        ["x".repeat(500), 0, 113267],
        // Hashes to exactly -2 ** 31.
        ["polygenelubricants", 0, 477207],
    ])("never changes the slot of %s", (id, slot, wideSlot) => {
        expect(getPresenceSlot(id)).toBe(slot);
        expect(getPresenceSlot(id, 1_000_003)).toBe(wideSlot);
    });

    it("always lands inside the slot range", () => {
        for (const id of ["", "a", "user-1", "ünïcode", "x".repeat(500)]) {
            const slot = getPresenceSlot(id);
            expect(slot).toBeGreaterThanOrEqual(0);
            expect(slot).toBeLessThan(PRESENCE_SLOT_COUNT);
        }
    });

    it("honours a custom slot count", () => {
        for (const id of ["a", "b", "c", "d", "e"]) {
            expect(getPresenceSlot(id, 4)).toBeLessThan(4);
        }
    });

    it("spreads different ids over more than one slot", () => {
        const slots = new Set(
            Array.from({ length: 40 }, (_, i) => getPresenceSlot(`u${i}`)),
        );
        expect(slots.size).toBeGreaterThan(3);
    });

    it("builds a one-based CSS variable reference", () => {
        expect(presenceVar("user-1")).toBe(
            `var(--color-brand-presence-${getPresenceSlot("user-1") + 1})`,
        );
    });

    it("returns a theme-independent hex for awareness payloads", () => {
        expect(getUserColor("user-1")).toMatch(/^#[0-9a-f]{6}$/);
        expect(getUserColor("user-1")).toBe(getUserColor("user-1"));
    });
});
