import {
    byPosition,
    makeRoom,
    MIN_POSITION_GAP,
    POSITION_GAP,
    positionBetween,
} from "@/features/task/lib/position";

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

describe("makeRoom", () => {
    const at = (id: string, position: number) => ({ id, position });

    it("puts 200 cards in a row right below the top one", () => {
        let column = ["top", "a", "b", "last"].map((id, i) =>
            at(id, (i + 1) * POSITION_GAP),
        );
        for (let drop = 1; drop <= 200; drop++) {
            const [top, second, third, last] = column;
            const rest = [top, second, last];
            const { position, shifted } = makeRoom(rest, {
                position: positionBetween(top.position, second.position),
                aboveId: top.id,
                belowId: second.id,
            });
            const moved = new Map(shifted.map((card) => [card.id, card]));
            column = [...rest, at(third.id, position)]
                .map((card) => moved.get(card.id) ?? card)
                .sort(byPosition);
            expect(column.map((card) => card.id)).toEqual([
                top.id,
                third.id,
                second.id,
                last.id,
            ]);
            expect(column[0]).toEqual(top);
            expect(
                column[1].position - column[0].position,
            ).toBeGreaterThanOrEqual(MIN_POSITION_GAP);
        }
    });

    it("moves only the cards that are in the way", () => {
        const column = [at("a", 0), at("b", 0), at("c", 5000), at("d", 5001)];
        expect(makeRoom(column, { position: 0, aboveId: "a" })).toEqual({
            position: 1024,
            shifted: [at("b", 2048)],
        });
    });

    it("trusts the neighbours over a position from an outdated board", () => {
        const column = [at("a", 1024), at("b", 2048), at("c", 3072)];
        const stale = { position: 9000 };
        expect(makeRoom(column, { ...stale, aboveId: "a" }).position).toBe(
            1536,
        );
        // The one above has left the column.
        expect(
            makeRoom(column, { ...stale, aboveId: "gone", belowId: "c" })
                .position,
        ).toBe(2560);
        expect(makeRoom(column, stale).position).toBe(9000);
    });

    it("keeps a position that fits between the neighbours", () => {
        const column = [at("a", 1024), at("b", 2048)];
        expect(
            makeRoom(column, { position: 1100, aboveId: "a", belowId: "b" }),
        ).toEqual({ position: 1100, shifted: [] });
    });
});
