import {
    createTaskSchema,
    deleteTaskSchema,
    moveTaskSchema,
    setTaskPrioritySchema,
    taskPrioritySchema,
    taskStatusSchema,
    updateTaskSchema,
} from "@/schemas/task";

describe("createTaskSchema", () => {
    it("applies defaults and trims the title", () => {
        const task = createTaskSchema.parse({
            workspaceId: "w1",
            title: "  Ship it ",
        });
        expect(task).toMatchObject({
            title: "Ship it",
            status: "TODO",
            priority: "MEDIUM",
        });
    });

    it("rejects blank and over-long titles", () => {
        expect(
            createTaskSchema.safeParse({ workspaceId: "w1", title: "   " })
                .success,
        ).toBe(false);
        expect(
            createTaskSchema.safeParse({
                workspaceId: "w1",
                title: "x".repeat(201),
            }).success,
        ).toBe(false);
    });

    it("allows blank optional form fields", () => {
        expect(
            createTaskSchema.safeParse({
                workspaceId: "w1",
                title: "T",
                description: "",
                assigneeId: "",
                dueDate: "",
            }).success,
        ).toBe(true);
    });

    it("rejects unknown status or priority values", () => {
        expect(
            createTaskSchema.safeParse({
                workspaceId: "w1",
                title: "T",
                status: "ARCHIVED",
            }).success,
        ).toBe(false);
        expect(taskPrioritySchema.safeParse("CRITICAL").success).toBe(false);
    });
});

describe("due dates", () => {
    const schemas = {
        create: (dueDate: unknown) =>
            createTaskSchema.safeParse({
                workspaceId: "w1",
                title: "T",
                dueDate,
            }),
        update: (dueDate: unknown) =>
            updateTaskSchema.safeParse({ taskId: "t1", userId: "u1", dueDate }),
    };

    it.each(["create", "update"] as const)(
        "%s rejects absurd and invalid dates with a readable error",
        (name) => {
            for (const dueDate of [
                "20270-12-22",
                "+020270-12-22",
                "1999-12-31",
                "2101-01-01",
                "2026-02-30",
                "2026-13-01",
                "tomorrow",
            ]) {
                const result = schemas[name](dueDate);
                expect(result.success).toBe(false);
                expect(result.error?.issues[0]?.message).toMatch(/due date/);
            }
        },
    );

    it.each(["create", "update"] as const)(
        "%s accepts a real day and a blank",
        (name) => {
            for (const dueDate of ["2026-12-22", "2028-02-29", "", undefined]) {
                expect(schemas[name](dueDate).success).toBe(true);
            }
        },
    );
});

describe("task mutation schemas", () => {
    it("exposes the five board columns as statuses", () => {
        expect(taskStatusSchema.options).toEqual([
            "BACKLOG",
            "TODO",
            "IN_PROGRESS",
            "REVIEW",
            "DONE",
        ]);
    });

    it("allows null to clear assignee and due date on update", () => {
        expect(
            updateTaskSchema.safeParse({
                taskId: "t1",
                userId: "u1",
                assigneeId: null,
                dueDate: null,
            }).success,
        ).toBe(true);
        expect(updateTaskSchema.safeParse({ title: "x" }).success).toBe(false);
    });

    it("requires a numeric position to move", () => {
        expect(
            moveTaskSchema.safeParse({
                taskId: "t1",
                userId: "u1",
                status: "DONE",
                position: "1",
            }).success,
        ).toBe(false);
        expect(
            moveTaskSchema.safeParse({
                taskId: "t1",
                userId: "u1",
                status: "DONE",
                position: 1.5,
            }).success,
        ).toBe(true);
    });

    it.each([NaN, Infinity, -Infinity, 1e300, -1e300])(
        "refuses the position %s",
        (position) => {
            const task = { taskId: "t1", userId: "u1", position };
            expect(
                moveTaskSchema.safeParse({ ...task, status: "DONE" }).success,
            ).toBe(false);
            expect(updateTaskSchema.safeParse(task).success).toBe(false);
        },
    );

    it("validates priority and delete payloads", () => {
        expect(
            setTaskPrioritySchema.safeParse({
                taskId: "t1",
                userId: "u1",
                priority: "HIGH",
            }).success,
        ).toBe(true);
        expect(
            deleteTaskSchema.safeParse({ taskId: "", userId: "u1" }).success,
        ).toBe(false);
    });
});

describe("text PostgreSQL cannot store", () => {
    it.each(["title", "description", "assigneeId", "workspaceId"])(
        "is refused in %s of a new task",
        (field) => {
            const result = createTaskSchema.safeParse({
                workspaceId: "w1",
                title: "Plan",
                [field]: "a\0b",
            });
            expect(result.success).toBe(false);
        },
    );

    it.each(["title", "description"])(
        "is refused in an updated %s",
        (field) => {
            expect(
                updateTaskSchema.safeParse({
                    taskId: "t1",
                    userId: "u1",
                    [field]: "a\0b",
                }).success,
            ).toBe(false);
        },
    );
});
