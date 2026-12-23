/**
 * @jest-environment ./jest.timezone-environment.mjs
 */
import {
    formatDueDate,
    getViewerToday,
    isPastDueDate,
    parseDueDate,
    toDueDateInputValue,
} from "@/lib/due-date";

declare const setTimeZone: (zone: string) => void;

const DUE = new Date("2026-12-22T00:00:00.000Z");

describe.each([
    // zone, last instant of Dec 22 there, first instant of Dec 23 there
    ["UTC", "2026-12-22T23:59:59.999Z", "2026-12-23T00:00:00.000Z"],
    [
        "America/Los_Angeles",
        "2026-12-23T07:59:59.999Z",
        "2026-12-23T08:00:00.000Z",
    ],
    ["Asia/Kolkata", "2026-12-22T18:29:59.999Z", "2026-12-22T18:30:00.000Z"],
    [
        "Pacific/Kiritimati",
        "2026-12-22T09:59:59.999Z",
        "2026-12-22T10:00:00.000Z",
    ],
])("a Dec 22 due date in %s", (zone, lastInstant, nextDay) => {
    beforeEach(() => setTimeZone(zone));

    it("really runs in that zone", () => {
        expect(new Date(nextDay).getDate()).toBe(23);
        expect(new Date(nextDay).getHours()).toBe(0);
    });

    it("shows and edits as Dec 22", () => {
        expect(formatDueDate(DUE)).toBe("Dec 22, 2026");
        expect(formatDueDate(DUE.toISOString())).toBe("Dec 22, 2026");
        expect(toDueDateInputValue(DUE)).toBe("2026-12-22");
        expect(parseDueDate("2026-12-22")).toEqual(DUE);
    });

    it("is overdue only once the day is over there", () => {
        expect(isPastDueDate(DUE, getViewerToday(new Date(lastInstant)))).toBe(
            false,
        );
        expect(isPastDueDate(DUE, getViewerToday(new Date(nextDay)))).toBe(
            true,
        );
    });
});

describe("toDueDateInputValue", () => {
    it("is blank for no date and for a stored date out of bounds", () => {
        expect(toDueDateInputValue(null)).toBe("");
        expect(
            toDueDateInputValue(new Date("+020270-12-22T00:00:00.000Z")),
        ).toBe("");
    });
});
