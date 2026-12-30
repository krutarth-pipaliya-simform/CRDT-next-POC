import { Prisma } from "@prisma/client";

import { deleteWorkspaceAction } from "@/features/workspace/actions/delete-workspace";
import { departureTransaction } from "@/features/workspace/lib/delete-membership";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn().mockResolvedValue("ADMIN"),
}));
jest.mock("@/features/billing/lib/cancel-workspace-billing", () => ({
    cancelWorkspaceBilling: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const conflict = new Prisma.PrismaClientKnownRequestError("conflict", {
    code: "P2034",
    clientVersion: "test",
});

beforeEach(() => resetDb());

describe("departureTransaction", () => {
    it("holds the board lock before it runs, serializable", async () => {
        const order: string[] = [];
        db.$executeRaw.mockImplementation(async () => order.push("lock"));
        await departureTransaction("w1", async () => order.push("run"));
        expect(order).toEqual(["lock", "run"]);
        expect(db.$executeRaw.mock.calls[0]).toContain("board:w1");
        expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
            isolationLevel: "Serializable",
        });
    });

    it("runs again when a task moved meanwhile", async () => {
        const run = jest
            .fn()
            .mockRejectedValueOnce(conflict)
            .mockResolvedValue("ok");
        expect(await departureTransaction("w1", run)).toBe("ok");
        expect(run).toHaveBeenCalledTimes(2);
    });

    it("gives up after five conflicts, and at once on another error", async () => {
        const run = jest.fn().mockRejectedValue(conflict);
        await expect(departureTransaction("w1", run)).rejects.toBe(conflict);
        expect(run).toHaveBeenCalledTimes(5);

        const broken = jest.fn().mockRejectedValue(new Error("down"));
        await expect(departureTransaction("w1", broken)).rejects.toThrow();
        expect(broken).toHaveBeenCalledTimes(1);
    });
});

it("deleting a workspace takes the board lock before any row lock", async () => {
    signInAs("u1");
    db.workspaceMember.findFirst.mockResolvedValue(null);
    await deleteWorkspaceAction("w1");
    expect(db.$executeRaw.mock.calls[0]).toContain("board:w1");
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        db.$queryRaw.mock.invocationCallOrder[0],
    );
});
