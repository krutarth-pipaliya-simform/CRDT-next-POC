import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { createTaskSchema } from "@/schemas/task";
import { makeTask } from "@/test/factories";
import { db, resetDb } from "@/test/mock-db";

import { createTaskForUser } from "./create-task";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/activity/lib/record-activity", () => ({
    recordActivity: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRoleForUser: jest.fn(),
}));

const KEY = "3f0c2a52-6a0b-4e3e-9d0a-0f6f1c1f7a11";
const role = jest.mocked(getWorkspaceRoleForUser);

const assignee = {
    id: "m2",
    userId: "u2",
    user: { id: "u2", name: "Bea", image: null },
};

function input(overrides: Record<string, unknown> = {}) {
    return createTaskSchema.parse({
        workspaceId: "w1",
        title: "Plan",
        ...overrides,
    });
}

function uniqueViolation() {
    return new Prisma.PrismaClientKnownRequestError("duplicate", {
        code: "P2002",
        clientVersion: "test",
    });
}

beforeEach(() => {
    resetDb();
    role.mockResolvedValue("MEMBER");
});

describe("createTaskForUser", () => {
    it("adds the task below the column and announces it", async () => {
        db.task.findFirst.mockResolvedValue({ position: 2048 });
        db.workspaceMember.findFirst.mockResolvedValue({ id: "m2" });
        const task = makeTask({ assignee });
        db.task.create.mockResolvedValue(task);

        const outcome = await createTaskForUser(
            "u1",
            input({ assigneeId: "m2", dueDate: "2026-03-01", clientKey: KEY }),
        );

        expect(outcome).toEqual({ success: true, data: task, created: true });
        expect(db.task.create.mock.calls[0][0].data).toMatchObject({
            position: 3072,
            dueDate: new Date("2026-03-01"),
            assigneeId: "m2",
            clientKey: KEY,
        });
        expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({ actorId: "u1", recipientIds: ["u2"] }),
        );
        expect(
            jest.mocked(recordActivity).mock.calls.map(([event]) => event.kind),
        ).toEqual(["TASK_CREATED", "TASK_ASSIGNED"]);
        expect(revalidatePath).toHaveBeenCalledWith("/w1/tasks");
    });

    it("does not notify people about their own task", async () => {
        db.workspaceMember.findFirst.mockResolvedValue({ id: "m2" });
        db.task.create.mockResolvedValue(makeTask({ assignee }));
        await createTaskForUser("u2", input({ assigneeId: "m2" }));
        expect(notify).not.toHaveBeenCalled();
    });

    it("stores a blank due date as none and refuses an unreal one", async () => {
        db.task.create.mockResolvedValue(makeTask());
        await createTaskForUser("u1", input({ dueDate: "" }));
        expect(db.task.create.mock.calls[0][0].data.dueDate).toBeNull();
        expect(() => input({ dueDate: "2026-02-30" })).toThrow();
    });

    it("stamps the completion of a task created as Completed", async () => {
        db.task.create.mockResolvedValue(makeTask());
        await createTaskForUser("u1", input({ status: "DONE" }));
        await createTaskForUser("u1", input({ status: "TODO" }));
        const [done, todo] = db.task.create.mock.calls;
        expect(done[0].data.completedAt).toBeInstanceOf(Date);
        expect(todo[0].data.completedAt).toBeNull();
    });

    it("never reads or returns the assignee's email address", async () => {
        db.workspaceMember.findFirst.mockResolvedValue({ id: "m2" });
        const unnamed = { id: "user-1234", name: null, image: null };
        db.task.create.mockResolvedValue({
            ...makeTask(),
            assignee: { ...assignee, user: unnamed },
        });
        const outcome = await createTaskForUser(
            "u1",
            input({ assigneeId: "m2" }),
        );
        expect(outcome).toMatchObject({
            data: { assignee: { user: { name: "Unnamed member 1234" } } },
        });
        expect(
            JSON.stringify(db.task.create.mock.calls[0][0].include),
        ).not.toContain("email");
    });

    it.each([null, "GUEST" as const])("refuses the role %s", async (value) => {
        role.mockResolvedValue(value);
        const outcome = await createTaskForUser(
            "u1",
            input({ clientKey: KEY }),
        );
        expect(outcome).toMatchObject({ success: false, code: "FORBIDDEN" });
        expect(db.task.findUnique).not.toHaveBeenCalled();
        expect(db.task.create).not.toHaveBeenCalled();
    });

    it("refuses an assignee from outside the workspace", async () => {
        db.workspaceMember.findFirst.mockResolvedValue(null);
        const outcome = await createTaskForUser(
            "u1",
            input({ assigneeId: "m9" }),
        );
        expect(outcome).toMatchObject({ success: false, code: "INVALID" });
        expect(db.task.create).not.toHaveBeenCalled();
    });

    it("reports a database failure", async () => {
        db.task.create.mockRejectedValue(new Error("down"));
        expect(await createTaskForUser("u1", input())).toMatchObject({
            success: false,
            code: "FAILED",
        });
    });
});

describe("sending the same task twice", () => {
    it("returns the first one and announces nothing", async () => {
        const task = makeTask({ clientKey: KEY });
        db.task.findUnique.mockResolvedValue(task);
        const outcome = await createTaskForUser(
            "u1",
            input({ clientKey: KEY }),
        );
        expect(outcome).toEqual({ success: true, data: task, created: false });
        expect(db.task.create).not.toHaveBeenCalled();
        expect(recordActivity).not.toHaveBeenCalled();
    });

    it("does so when both arrive at once", async () => {
        const task = makeTask({ clientKey: KEY });
        db.task.findUnique.mockResolvedValueOnce(null).mockResolvedValue(task);
        db.task.create.mockRejectedValue(uniqueViolation());
        const outcome = await createTaskForUser(
            "u1",
            input({ clientKey: KEY }),
        );
        expect(outcome).toEqual({ success: true, data: task, created: false });
        expect(recordActivity).not.toHaveBeenCalled();
    });

    it("fails when the other one cannot be found", async () => {
        db.task.findUnique
            .mockResolvedValueOnce(null)
            .mockRejectedValue(new Error("down"));
        db.task.create.mockRejectedValue(uniqueViolation());
        expect(
            await createTaskForUser("u1", input({ clientKey: KEY })),
        ).toMatchObject({ success: false, code: "FAILED" });
    });

    it("never reveals a task of another workspace", async () => {
        db.task.findUnique.mockResolvedValue(
            makeTask({ workspaceId: "w2", title: "Secret" }),
        );
        const outcome = await createTaskForUser(
            "u1",
            input({ clientKey: KEY }),
        );
        expect(outcome).toMatchObject({ success: false, code: "INVALID" });
        expect(JSON.stringify(outcome)).not.toContain("Secret");
    });
});
