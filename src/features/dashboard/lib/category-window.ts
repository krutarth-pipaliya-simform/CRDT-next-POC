/**
 * The window of a category axis a chart opens on when it has more rows than
 * fit: the last `visible` indexes, because a horizontal bar chart draws its
 * first category at the bottom and the leaderboard puts the strongest last.
 * Null when everything fits and no zoom is needed.
 */
export function topCategoryWindow(
    total: number,
    visible: number,
): { startValue: number; endValue: number } | null {
    if (visible < 1 || total <= visible) return null;
    return { startValue: total - visible, endValue: total - 1 };
}
