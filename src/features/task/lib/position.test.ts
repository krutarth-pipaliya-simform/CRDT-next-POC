import { POSITION_GAP, positionBetween } from "@/features/task/lib/position";

describe("positionBetween", () => {
    it("takes the midpoint between two neighbours", () => {
        expect(positionBetween(10, 20)).toBe(15);
    });

    it("steps a gap past the only neighbour", () => {
        expect(positionBetween(10, undefined)).toBe(10 + POSITION_GAP);
        expect(positionBetween(undefined, 10)).toBe(10 - POSITION_GAP);
    });

    it("starts an empty column at one gap", () => {
        expect(positionBetween(undefined, undefined)).toBe(POSITION_GAP);
    });

    it("treats zero as a real neighbour", () => {
        expect(positionBetween(0, 10)).toBe(5);
    });
});
