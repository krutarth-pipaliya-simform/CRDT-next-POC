import {
    conflictingFields,
    toTaskValues,
    type TaskValues,
} from "@/features/task/lib/task-edit";
import { makeTask } from "@/test/factories";

const values = (overrides: Partial<TaskValues> = {}): TaskValues => ({
    ...toTaskValues(makeTask()),
    ...overrides,
});

describe("toTaskValues", () => {
    it("reads a task as the form shows it", () => {
        expect(
            toTaskValues(
                makeTask({ dueDate: new Date("2026-03-01"), assigneeId: "m1" }),
            ),
        ).toEqual({
            title: "Write docs",
            description: "",
            status: "TODO",
            priority: "MEDIUM",
            assigneeId: "m1",
            dueDate: "2026-03-01",
        });
        expect(toTaskValues(makeTask())).toMatchObject({
            assigneeId: "",
            dueDate: "",
        });
    });
});

describe("conflictingFields", () => {
    const base = { title: "Old", priority: "LOW" as const };

    it("names a field both people changed", () => {
        expect(
            conflictingFields(values({ title: "Theirs" }), base, {
                title: "Mine",
            }),
        ).toEqual(["title"]);
    });

    it("ignores fields only the other person changed", () => {
        expect(
            conflictingFields(
                values({ title: "Old", priority: "URGENT" }),
                { title: "Old" },
                { title: "Mine" },
            ),
        ).toEqual([]);
    });

    it("ignores two people making the same change", () => {
        expect(
            conflictingFields(values({ title: "Same" }), base, {
                title: "Same",
            }),
        ).toEqual([]);
    });

    it("notices text someone cleared", () => {
        expect(
            conflictingFields(
                values({ description: "" }),
                { description: "Long text" },
                { description: "Long text, edited" },
            ),
        ).toEqual(["description"]);
    });
});
