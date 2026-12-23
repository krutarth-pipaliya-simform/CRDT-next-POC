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
