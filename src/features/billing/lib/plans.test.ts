import {
    cheapestPlanWithPerk,
    cheapestPlanWithRange,
    isUpgrade,
    PAID_PLANS,
    PLAN_ORDER,
    planAllowsRange,
    planHasPerk,
    PLANS,
} from "@/features/billing/lib/plans";

describe("plan catalog", () => {
    it("has an entry for every ordered plan, keyed by its own id", () => {
        for (const id of PLAN_ORDER) {
            expect(PLANS[id].id).toBe(id);
        }
        expect(PAID_PLANS).toEqual(["PRO", "ENTERPRISE"]);
    });

    it("widens the analytics history with each tier", () => {
        expect(PLANS.FREE.analyticsRanges).toEqual(["7d"]);
        expect(PLANS.PRO.analyticsRanges).toEqual(["7d", "30d", "90d"]);
        expect(PLANS.ENTERPRISE.analyticsRanges).toContain("365d");
    });
});

describe("isUpgrade", () => {
    it("is true only when moving up the catalog order", () => {
        expect(isUpgrade("FREE", "PRO")).toBe(true);
        expect(isUpgrade("PRO", "ENTERPRISE")).toBe(true);
        expect(isUpgrade("ENTERPRISE", "PRO")).toBe(false);
        expect(isUpgrade("PRO", "PRO")).toBe(false);
    });
});

describe("planAllowsRange", () => {
    it("gates ranges by plan", () => {
        expect(planAllowsRange("FREE", "7d")).toBe(true);
        expect(planAllowsRange("FREE", "30d")).toBe(false);
        expect(planAllowsRange("PRO", "90d")).toBe(true);
        expect(planAllowsRange("PRO", "365d")).toBe(false);
        expect(planAllowsRange("ENTERPRISE", "365d")).toBe(true);
    });
});

describe("cheapestPlanWithRange", () => {
    it("names the first plan that includes the range", () => {
        expect(cheapestPlanWithRange("7d")).toBe("FREE");
        expect(cheapestPlanWithRange("30d")).toBe("PRO");
        expect(cheapestPlanWithRange("365d")).toBe("ENTERPRISE");
    });
});

describe("plan perks", () => {
    it("gives Free no paid perks", () => {
        expect(PLANS.FREE.perks).toEqual([]);
        expect(planHasPerk("FREE", "contributorLeaderboard")).toBe(false);
        expect(planHasPerk("FREE", "invoiceHistory")).toBe(false);
    });

    it("unlocks reporting on Pro and invoice history only on Enterprise", () => {
        expect(planHasPerk("PRO", "contributorLeaderboard")).toBe(true);
        expect(planHasPerk("PRO", "priorityMix")).toBe(true);
        expect(planHasPerk("PRO", "invoiceHistory")).toBe(false);
        expect(planHasPerk("ENTERPRISE", "invoiceHistory")).toBe(true);
    });

    it("keeps every perk of a lower tier in the tiers above it", () => {
        for (let i = 1; i < PLAN_ORDER.length; i += 1) {
            for (const perk of PLANS[PLAN_ORDER[i - 1]].perks) {
                expect(PLANS[PLAN_ORDER[i]].perks).toContain(perk);
            }
        }
    });

    it("names the cheapest plan with a perk", () => {
        expect(cheapestPlanWithPerk("contributorLeaderboard")).toBe("PRO");
        expect(cheapestPlanWithPerk("invoiceHistory")).toBe("ENTERPRISE");
    });
});
