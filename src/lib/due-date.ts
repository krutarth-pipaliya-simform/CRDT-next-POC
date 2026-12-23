/**
 * A due date is a calendar day, not an instant. It is stored as UTC midnight
 * of that day, so it is always read back in UTC and never in the viewer's
 * zone, where it could be the day before.
 */

/** Bounds for a due date, as `<input type="date">` values. */
export const DUE_DATE_MIN = "2000-01-01";
export const DUE_DATE_MAX = "2100-12-31";

export const DUE_DATE_ERROR =
    "Enter a real due date between the years 2000 and 2100";

/** Parses `YYYY-MM-DD`; null when it is not a real day within the bounds. */
export function parseDueDate(value: string): Date | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    if (value < DUE_DATE_MIN || value > DUE_DATE_MAX) return null;

    const date = new Date(`${value}T00:00:00.000Z`);
    // Feb 30 either fails to parse or rolls over into March.
    const isRealDay =
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    return isRealDay ? date : null;
}

/**
 * The value for a date input. Empty for no date, and for a stored date the
 * input could not show (rows saved before the bounds existed).
 */
export function toDueDateInputValue(dueDate: Date | string | null): string {
    if (!dueDate) return "";
    const value = new Date(dueDate).toISOString().slice(0, 10);
    return parseDueDate(value) ? value : "";
}

/** One fixed format and zone, so the server and every viewer print the same day. */
export function formatDueDate(dueDate: Date | string): string {
    return new Date(dueDate).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
    });
}

/** The viewer's current calendar day, on the same scale as a stored due date. */
export function getViewerToday(now: Date = new Date()): number {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Overdue only once the whole day has passed for the viewer. */
export function isPastDueDate(dueDate: Date | string, today: number): boolean {
    return new Date(dueDate).getTime() < today;
}
