/** Gap left between positions so a card can later slot in between. */
export const POSITION_GAP = 1024;

/** A position that sorts between two neighbours, either of which may be missing. */
export function positionBetween(
    previous: number | undefined,
    next: number | undefined,
): number {
    if (previous !== undefined && next !== undefined) {
        return (previous + next) / 2;
    }
    if (previous !== undefined) return previous + POSITION_GAP;
    if (next !== undefined) return next - POSITION_GAP;
    return POSITION_GAP;
}

/**
 * The least room kept between two cards. Every drop into the same gap halves
 * it, and a halving that no longer fits in a float gives two cards one
 * position. This stops far above that, so a board that has yet to hear of the
 * new positions can still tell its cards apart.
 */
export const MIN_POSITION_GAP = 1 / 1024;

export interface PlacedCard {
    id: string;
    position: number;
}

/** The cards a dropped card was shown between, where there were any. */
export interface DropNeighbours {
    aboveId?: string;
    belowId?: string;
}

/** Top to bottom. A tie goes by id, so every open board shows one order. */
export function byPosition(a: PlacedCard, b: PlacedCard): number {
    return a.position - b.position || (a.id < b.id ? -1 : 1);
}

/**
 * The index in `column` (sorted, without the dropped card) that the card
 * takes: right below the one above it, else right above the one below, else
 * null when neither is there.
 */
export function dropIndex(
    column: readonly PlacedCard[],
    { aboveId, belowId }: DropNeighbours,
): number | null {
    const above = column.findIndex((card) => card.id === aboveId);
    if (above !== -1) return above + 1;
    const below = column.findIndex((card) => card.id === belowId);
    return below === -1 ? null : below;
}

/**
 * Where a dropped card goes in `column` (sorted, without that card), and the
 * cards below it that must move down because the gap is used up. The
 * neighbours decide; `position` was computed on a board that may be out of
 * date, so it counts only where it agrees with them or none are left. The
 * cards above never move, so the position its own board shows stays right.
 */
export function makeRoom(
    column: readonly PlacedCard[],
    { position, ...neighbours }: DropNeighbours & { position: number },
): { position: number; shifted: PlacedCard[] } {
    const index =
        dropIndex(column, neighbours) ??
        column.filter((card) => card.position <= position).length;
    const above = column[index - 1]?.position;
    const below = column[index]?.position;
    const fits = (value: number) =>
        (above === undefined || value - above >= MIN_POSITION_GAP) &&
        (below === undefined || below - value >= MIN_POSITION_GAP);

    const free =
        [position, positionBetween(above, below)].find(fits) ??
        positionBetween(above, undefined);

    const shifted: PlacedCard[] = [];
    let last = free;
    for (const { id, position: current } of column.slice(index)) {
        if (current - last >= MIN_POSITION_GAP) break;
        last += POSITION_GAP;
        shifted.push({ id, position: last });
    }
    return { position: free, shifted };
}
