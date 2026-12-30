import type { ActivityPayload } from "../types";
import { mergeActivity, toActivityPayload } from "./serialize";

function event(id: string, createdAt: string): ActivityPayload {
    return {
        id,
        kind: "TASK_CREATED",
        workspaceId: "w1",
        subject: id,
        detail: null,
        href: null,
        createdAt,
        actor: null,
    };
}

describe("toActivityPayload", () => {
    it("serializes the date", () => {
        const payload = toActivityPayload({
            ...event("a", ""),
            createdAt: new Date("2026-01-01T00:00:00Z"),
        });
        expect(payload.createdAt).toBe("2026-01-01T00:00:00.000Z");
    });

    it("drops an email address stored as the assignee, but keeps a name", () => {
        const detail = (value: string) =>
            toActivityPayload({
                ...event("a", ""),
                detail: value,
                createdAt: new Date(0),
            }).detail;
        expect(detail("secret@x.co")).toBeNull();
        expect(detail("Ada Lovelace")).toBe("Ada Lovelace");

        const start = performance.now();
        const long = `${"@".repeat(100_000)} x`;
        expect(detail(long)).toBe(long);
        expect(performance.now() - start).toBeLessThan(1000);
    });
});

describe("mergeActivity", () => {
    it("orders newest first, drops duplicates and caps the list", () => {
        const older = event("a", "2026-01-01T00:00:00.000Z");
        const newer = event("b", "2026-01-02T00:00:00.000Z");
        const newest = event("c", "2026-01-03T00:00:00.000Z");

        expect(
            mergeActivity([older, newer], [newest, newer], 10).map((e) => e.id),
        ).toEqual(["c", "b", "a"]);
        expect(
            mergeActivity([older, newer], [newest], 2).map((e) => e.id),
        ).toEqual(["c", "b"]);
    });

    it("breaks a timestamp tie by id so the order is stable", () => {
        const at = "2026-01-01T00:00:00.000Z";
        expect(
            mergeActivity([event("a", at)], [event("b", at)], 10).map(
                (e) => e.id,
            ),
        ).toEqual(["b", "a"]);
    });
});
