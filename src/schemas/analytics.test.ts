import { TaskPriority } from "@prisma/client";

import {
    ANALYTICS_PRIORITIES,
    UNASSIGNED,
    analyticsHref,
    analyticsSearchParamsSchema,
    RANGE_DAYS,
    RANGE_LABELS,
} from "@/schemas/analytics";

describe("analyticsSearchParamsSchema", () => {
    it.each(["7d", "30d", "90d", "365d"])("accepts %s", (range) => {
        expect(analyticsSearchParamsSchema.parse({ range }).range).toBe(range);
    });

    it("falls back to 7d for unknown or missing values", () => {
        expect(analyticsSearchParamsSchema.parse({ range: "1y" }).range).toBe(
            "7d",
        );
        expect(analyticsSearchParamsSchema.parse({}).range).toBe("7d");
        expect(analyticsSearchParamsSchema.parse({ range: 5 }).range).toBe(
            "7d",
        );
    });

    it("has a day count and label for every range", () => {
        expect(Object.keys(RANGE_DAYS)).toEqual(Object.keys(RANGE_LABELS));
        expect(RANGE_DAYS["365d"]).toBe(365);
    });
});

describe("analytics filters (FR-18)", () => {
    it("lists exactly the priorities Prisma knows", () => {
        expect([...ANALYTICS_PRIORITIES].sort()).toEqual(
            Object.values(TaskPriority).sort(),
        );
    });

    it("keeps valid filters and drops anything else", () => {
        expect(
            analyticsSearchParamsSchema.parse({
                range: "30d",
                assignee: "cm123abc",
                priority: "HIGH",
            }),
        ).toEqual({ range: "30d", assignee: "cm123abc", priority: "HIGH" });
        expect(
            analyticsSearchParamsSchema.parse({ assignee: UNASSIGNED })
                .assignee,
        ).toBe("none");

        const junk = analyticsSearchParamsSchema.parse({
            assignee: "../../x",
            priority: "CRITICAL",
        });
        expect(junk.assignee).toBeUndefined();
        expect(junk.priority).toBeUndefined();
        expect(
            analyticsSearchParamsSchema.parse({ assignee: ["a", "b"] })
                .assignee,
        ).toBeUndefined();
    });

    it("builds links that keep only the filters that are set", () => {
        expect(analyticsHref("w1", { range: "90d" })).toBe(
            "/w1/analytics?range=90d",
        );
        expect(
            analyticsHref("w1", {
                range: "7d",
                assignee: "m1",
                priority: "URGENT",
            }),
        ).toBe("/w1/analytics?range=7d&assignee=m1&priority=URGENT");
    });
});
