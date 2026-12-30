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

beforeEach(() => resetDb());

describe("departureTransaction", () => {
    it("holds the members lock and the board lock before it runs", async () => {
        const order: unknown[] = [];
        db.$executeRaw.mockImplementation(async (_sql, name) =>
            order.push(name),
        );
        await departureTransaction("w1", async () => order.push("run"));
        expect(order).toEqual(["members:w1", "board:w1", "run"]);
        expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
            isolationLevel: "ReadCommitted",
        });
    });
});

it("deleting a workspace takes the members lock, the board lock, then row locks", async () => {
    signInAs("u1");
    db.workspaceMember.findFirst.mockResolvedValue(null);
    await deleteWorkspaceAction("w1");
    expect(db.$executeRaw.mock.calls.map(([, name]) => name)).toEqual([
        "members:w1",
        "board:w1",
    ]);
    expect(db.$executeRaw.mock.invocationCallOrder[1]).toBeLessThan(
        db.$queryRaw.mock.invocationCallOrder[0],
    );
});
