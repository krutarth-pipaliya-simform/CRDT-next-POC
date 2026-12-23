import { removeMemberAction } from "@/features/workspace/actions/remove-member";
import { updateMemberRoleAction } from "@/features/workspace/actions/update-member-role";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { boardBus } from "@/lib/board-bus";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

function targetHasRole(role: string) {
    db.workspaceMember.findUnique.mockResolvedValue({
        workspaceId: "w1",
        userId: "u2",
        role,
    });
}

const revoked = (roles: string[]) => ({
    where: {
        workspaceId: "w1",
        usedAt: null,
        expiresAt: { gt: expect.any(Date) },
        role: { in: roles },
    },
});

beforeEach(() => {
    resetDb();
    auth.mockReset();
    signInAs("admin");
    jest.mocked(getWorkspaceRole).mockResolvedValue("ADMIN");
    db.$transaction.mockImplementation((run) => run(db));
    db.workspaceMember.findFirst.mockResolvedValue({ id: "m-admin" });
    db.task.findMany.mockResolvedValue([]);
});

describe("outstanding invite links", () => {
    it.each([
        ["MEMBER", "GUEST", ["ADMIN", "MEMBER"]],
        ["ADMIN", "GUEST", ["ADMIN", "MEMBER"]],
        ["ADMIN", "MEMBER", ["ADMIN"]],
    ])(
        "lowering %s to %s revokes links granting %p, before the role changes",
        async (from, role, roles) => {
            targetHasRole(from);
            await expect(
                updateMemberRoleAction({
                    workspaceId: "w1",
                    memberId: "m2",
                    role,
                }),
            ).resolves.toEqual({ success: true });

            const { deleteMany } = db.workspaceInvitation;
            expect(deleteMany).toHaveBeenCalledWith(revoked(roles));
            expect(deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
                db.workspaceMember.update.mock.invocationCallOrder[0],
            );
        },
    );

    it.each([
        ["GUEST", "MEMBER"],
        ["MEMBER", "MEMBER"],
    ])("%s to %s leaves links alone", async (from, role) => {
        targetHasRole(from);
        await updateMemberRoleAction({
            workspaceId: "w1",
            memberId: "m2",
            role,
        });
        expect(db.workspaceInvitation.deleteMany).not.toHaveBeenCalled();
    });

    it("removing a member revokes every one", async () => {
        targetHasRole("GUEST");
        await expect(removeMemberAction("w1", "m2")).resolves.toEqual({
            success: true,
        });
        expect(db.workspaceInvitation.deleteMany).toHaveBeenCalledWith(
            revoked(["ADMIN", "MEMBER", "GUEST"]),
        );
        expect(db.workspaceMember.delete).toHaveBeenCalled();
    });

    it("a refused removal revokes nothing", async () => {
        db.workspaceMember.findFirst.mockResolvedValue(null);
        targetHasRole("GUEST");
        const result = await removeMemberAction("w1", "m2");
        expect(result.error).toContain("Forbidden");
        expect(db.workspaceInvitation.deleteMany).not.toHaveBeenCalled();
    });
});

it("removing a member closes their board and frees their tasks on others", async () => {
    targetHasRole("MEMBER");
    db.task.findMany.mockResolvedValue([{ id: "t1" }]);
    const listener = jest.fn();
    const stop = boardBus.subscribe("w1", listener);
    await removeMemberAction("w1", "m2");
    stop();
    expect(listener.mock.calls).toEqual([
        [{ roleOf: "u2" }],
        [{ taskId: "t1" }],
    ]);
});

it.each([
    ["MEMBER", "GUEST", [[{ roleOf: "u2" }]]],
    ["GUEST", "MEMBER", [[{ roleOf: "u2" }]]],
    ["GUEST", "GUEST", []],
])("%s to %s tells open boards %j", async (from, role, told) => {
    targetHasRole(from);
    const listener = jest.fn();
    const stop = boardBus.subscribe("w1", listener);
    await updateMemberRoleAction({ workspaceId: "w1", memberId: "m2", role });
    stop();
    expect(listener.mock.calls).toEqual(told);
});
