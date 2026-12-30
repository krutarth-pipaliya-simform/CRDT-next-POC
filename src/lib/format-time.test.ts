/**
 * @jest-environment ./jest.timezone-environment.mjs
 */
import {
    formatCalendarDate,
    formatClockTime,
    formatDayLabel,
    formatRelativeTime,
} from "@/lib/format-time";

declare const setTimeZone: (zone: string) => void;

afterEach(() => setTimeZone("UTC"));

const NOW = new Date("2026-03-15T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("formatRelativeTime", () => {
    it.each([
        [30_000, "now"],
        [4 * MIN, "4m"],
        [59 * MIN, "59m"],
        [3 * HOUR, "3h"],
        [2 * DAY, "2d"],
    ])("renders %i ms ago as %s", (elapsed, expected) => {
        expect(formatRelativeTime(ago(elapsed), NOW)).toBe(expected);
    });

    it("falls back to an absolute date after a week", () => {
        // The date is rendered in the runtime's locale, so the expectation
        // is too: "Mar 5" under en-US, "5. März" under de-DE.
        const date = ago(10 * DAY);
        expect(formatRelativeTime(date, NOW)).toBe(
            date.toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
            }),
        );
    });

    it("accepts ISO strings", () => {
        expect(formatRelativeTime(ago(5 * MIN).toISOString(), NOW)).toBe("5m");
    });

    it("returns an empty string for an invalid date", () => {
        expect(formatRelativeTime("not a date", NOW)).toBe("");
    });

    it("defaults `now` to the current time", () => {
        expect(formatRelativeTime(new Date())).toBe("now");
    });
});

describe("formatClockTime", () => {
    it("renders hours and minutes", () => {
        expect(formatClockTime(new Date("2026-03-15T09:05:00.000Z"))).toMatch(
            /09:05/,
        );
    });

    it("accepts strings and rejects garbage", () => {
        expect(formatClockTime("2026-03-15T09:05:00.000Z")).toMatch(/09:05/);
        expect(formatClockTime("nope")).toBe("");
    });
});

describe("formatDayLabel", () => {
    it("labels today and yesterday", () => {
        expect(formatDayLabel(NOW, NOW)).toBe("Today");
        expect(formatDayLabel(ago(DAY), NOW)).toBe("Yesterday");
    });

    it.each([
        // season, now, the day before, two days before
        [
            "spring",
            "2026-03-09T00:30:00-04:00",
            "2026-03-08T12:00:00-04:00",
            "2026-03-07T12:00:00-05:00",
        ],
        [
            "autumn",
            "2026-11-01T23:30:00-05:00",
            "2026-10-31T12:00:00-04:00",
            "2026-10-30T12:00:00-04:00",
        ],
    ])(
        "counts calendar days across the %s clock change",
        (_season, now, dayBefore, twoDaysBefore) => {
            setTimeZone("America/New_York");
            const at = new Date(now);
            expect(formatDayLabel(now, at)).toBe("Today");
            expect(formatDayLabel(dayBefore, at)).toBe("Yesterday");
            expect(formatDayLabel(twoDaysBefore, at)).toBe(
                new Date(twoDaysBefore).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                }),
            );
        },
    );

    it("finds yesterday across a month and year boundary", () => {
        expect(
            formatDayLabel(
                "2025-12-31T12:00:00Z",
                new Date("2026-01-01T12:00:00Z"),
            ),
        ).toBe("Yesterday");
    });

    it("omits the year within the current year", () => {
        const label = formatDayLabel(new Date("2026-01-02T12:00:00Z"), NOW);
        expect(label).toMatch(/Jan/);
        expect(label).not.toMatch(/2026/);
    });

    it("includes the year for other years", () => {
        expect(formatDayLabel(new Date("2024-01-02T12:00:00Z"), NOW)).toMatch(
            /2024/,
        );
    });

    it("returns an empty string for an invalid date", () => {
        expect(formatDayLabel("nope", NOW)).toBe("");
    });

    it("defaults `now` to the current time", () => {
        expect(formatDayLabel(new Date())).toBe("Today");
    });
});

describe("formatCalendarDate", () => {
    it("formats in en-US regardless of the host locale", () => {
        expect(formatCalendarDate(new Date("2026-10-27T12:00:00Z"))).toBe(
            "Oct 27, 2026",
        );
        expect(formatCalendarDate("2026-10-27T12:00:00Z")).toBe("Oct 27, 2026");
    });

    it.each(["America/New_York", "UTC", "Asia/Kolkata"])(
        "shows a date without a time as that day in %s",
        (zone) => {
            setTimeZone(zone);
            expect(formatCalendarDate("2026-09-14")).toBe("Sep 14, 2026");
        },
    );

    it("shows a real time in the runtime's zone", () => {
        setTimeZone("America/New_York");
        const instant = "2026-09-14T02:00:00.000Z";
        expect(formatCalendarDate(instant)).toBe("Sep 13, 2026");
        expect(formatCalendarDate(new Date(instant))).toBe("Sep 13, 2026");
    });

    it("returns null for null and invalid dates", () => {
        expect(formatCalendarDate(null)).toBeNull();
        expect(formatCalendarDate("nope")).toBeNull();
    });

    it("gives the day in the zone it is asked for", () => {
        const instant = new Date("2026-12-31T20:00:00Z");
        expect(formatCalendarDate(instant, "UTC")).toBe("Dec 31, 2026");
        expect(formatCalendarDate(instant, "Asia/Kolkata")).toBe("Jan 1, 2027");
    });
});
