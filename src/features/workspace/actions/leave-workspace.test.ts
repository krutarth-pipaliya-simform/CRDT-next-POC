import { leaveWorkspaceAction } from "@/features/workspace/actions/leave-workspace";
import { boardBus } from "@/lib/board-bus";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const other = (role: string) => ({ id: "m2", userId: "u2", role });

/** Only the transaction's client answers, so a read outside it fails. */
const tx = {
    $executeRaw: jest.fn(),
    workspaceMember: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    task: { findMany: jest.fn() },
};

beforeEach(() => {
    resetDb();
    auth.mockReset();
    tx.$executeRaw.mockReset();
    Object.values(tx.workspaceMember).forEach((method) => method.mockReset());
    tx.task.findMany.mockResolvedValue([]);
    signInAs("u1");
    db.$transaction.mockImplementation((run) => run(tx));
});

describe("leaveWorkspaceAction", () => {
    it("reads under the members lock", async () => {
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "MEMBER",
        });
        await leaveWorkspaceAction("w1");
        expect(tx.$executeRaw.mock.calls[0]).toContain("members:w1");
        expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
            tx.workspaceMember.findFirst.mock.invocationCallOrder[0],
        );
    });

    it("tells open boards which tasks lost their assignee", async () => {
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "MEMBER",
        });
        tx.task.findMany.mockResolvedValue([{ id: "t1" }, { id: "t2" }]);
        const changed: unknown[] = [];
        const stop = boardBus.subscribe("w1", (change) => {
            changed.push(change);
        });
        await leaveWorkspaceAction("w1");
        stop();
        expect(tx.task.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { assigneeId: "m1" } }),
        );
        expect(changed).toEqual([
            { roleOf: "u1" },
            { taskId: "t1" },
            { taskId: "t2" },
        ]);
    });

    it("tells the new admin's open board, once it is saved", async () => {
        const changed: unknown[] = [];
        const stop = boardBus.subscribe("w1", (change) => {
            changed.push(change);
        });
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "ADMIN",
        });
        tx.workspaceMember.findMany.mockResolvedValue([other("GUEST")]);
        db.$transaction.mockImplementationOnce(async (run) => {
            const outcome = await run(tx);
            expect(changed).toEqual([]);
            return outcome;
        });
        await expect(leaveWorkspaceAction("w1", "m2")).resolves.toEqual({
            success: true,
        });
        stop();
        expect(changed).toEqual([{ roleOf: "u2" }, { roleOf: "u1" }]);
    });

    it.each(["MEMBER", "GUEST"])(
        "lets a %s leave without looking for an admin",
        async (role) => {
            tx.workspaceMember.findFirst.mockResolvedValue({ id: "m1", role });
            await expect(leaveWorkspaceAction("w1")).resolves.toEqual({
                success: true,
            });
            expect(tx.workspaceMember.findMany).not.toHaveBeenCalled();
            expect(tx.workspaceMember.delete).toHaveBeenCalledWith({
                where: { id: "m1" },
            });
        },
    );

    it("does not let a just-demoted admin appoint an admin", async () => {
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "MEMBER",
        });
        const result = await leaveWorkspaceAction("w1", "m2");
        expect(result.error).toContain("no longer an admin");
        expect(tx.workspaceMember.update).not.toHaveBeenCalled();
        expect(tx.workspaceMember.delete).not.toHaveBeenCalled();
    });

    it("lets an admin leave directly while another admin stays", async () => {
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "ADMIN",
        });
        tx.workspaceMember.findMany.mockResolvedValue([other("ADMIN")]);
        await expect(leaveWorkspaceAction("w1")).resolves.toEqual({
            success: true,
        });
        expect(tx.workspaceMember.update).not.toHaveBeenCalled();
    });

    it("appoints the chosen member before the last admin leaves", async () => {
        tx.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "ADMIN",
        });
        tx.workspaceMember.findMany.mockResolvedValue([other("GUEST")]);
        await expect(leaveWorkspaceAction("w1", "m2")).resolves.toEqual({
            success: true,
        });
        expect(tx.workspaceMember.update).toHaveBeenCalledWith({
            where: { id: "m2" },
            data: { role: "ADMIN" },
        });
    });

    it.each([
        ["no one else is there", [], undefined, "only member"],
        ["no admin stays", [other("MEMBER")], undefined, "must transfer"],
        ["the target has left", [other("MEMBER")], "m9", "not found"],
        ["the target is themselves", [other("MEMBER")], "m1", "yourself"],
    ])(
        "keeps an admin when %s",
        async (_label, others, target, expectedError) => {
            tx.workspaceMember.findFirst.mockResolvedValue({
                id: "m1",
                role: "ADMIN",
            });
            tx.workspaceMember.findMany.mockResolvedValue(others);
            const result = await leaveWorkspaceAction("w1", target);
            expect(result.error).toContain(expectedError);
            expect(tx.workspaceMember.delete).not.toHaveBeenCalled();
        },
    );
});
