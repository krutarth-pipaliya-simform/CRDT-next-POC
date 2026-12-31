import { revalidatePath } from "next/cache";

import { createInvitationAction } from "@/features/workspace/actions/create-invitation";
import { createWorkspaceAction } from "@/features/workspace/actions/create-workspace";
import { deleteWorkspaceAction } from "@/features/workspace/actions/delete-workspace";
import { joinWorkspaceAction } from "@/features/workspace/actions/join-workspace";
import { removeMemberAction } from "@/features/workspace/actions/remove-member";
import { updateMemberRoleAction } from "@/features/workspace/actions/update-member-role";
import { updateWorkspaceAction } from "@/features/workspace/actions/update-workspace";
import { CONFLICT_ERROR } from "@/features/workspace/lib/serialization-conflict";
import { deleteUploadFolder } from "@/lib/upload-storage";
import { formData } from "@/test/form-data";
import { signInAs, signOut, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";
import { prismaError } from "@/test/prisma-error";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/upload-storage", () => ({ deleteUploadFolder: jest.fn() }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/activity/lib/record-activity", () => ({
    recordActivity: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
    redirect: jest.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
    }),
}));

/** The caller's role, as the database has it; null is not a member. */
function callerIs(role: string | null) {
    db.workspaceMember.findFirst.mockResolvedValue(
        role && { id: "m-caller", role },
    );
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    callerIs("ADMIN");
    // Private, so only a membership gives a role.
    db.workspace.findUnique.mockResolvedValue({ visibility: "PRIVATE" });
    db.workspaceMember.findUnique.mockResolvedValue({
        workspaceId: "w1",
        userId: "u2",
        role: "MEMBER",
    });
    db.task.findMany.mockResolvedValue([]);
});

const settings = () => formData({ name: "Pit wall", visibility: "PUBLIC" });

/** What an action that needs an admin must not do for anyone else. */
function expectNothingWritten() {
    for (const write of [
        db.workspaceInvitation.create,
        db.workspaceInvitation.deleteMany,
        db.workspaceMember.update,
        db.workspaceMember.delete,
        db.workspace.update,
        db.workspace.delete,
        deleteUploadFolder,
        revalidatePath,
    ]) {
        expect(write).not.toHaveBeenCalled();
    }
}

/** The caller's row is read once more after the lock is taken. */
function expectLockedCheck() {
    expect(db.$executeRaw.mock.calls[0]).toContain("members:w1");
    const [lock] = db.$executeRaw.mock.invocationCallOrder;
    const reads = db.workspaceMember.findFirst.mock.invocationCallOrder;
    expect(reads.at(-1)).toBeGreaterThan(lock);
}

describe.each<[string, () => Promise<object>]>([
    ["invite", () => createInvitationAction("w1")],
    ["delete", () => deleteWorkspaceAction("w1")],
    ["remove a member", () => removeMemberAction("w1", "m2")],
    ["update settings", () => updateWorkspaceAction("w1", null, settings())],
    [
        "change a role",
        () =>
            updateMemberRoleAction({
                workspaceId: "w1",
                memberId: "m2",
                role: "GUEST",
            }),
    ],
])("%s", (_name, act) => {
    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect(await act()).toMatchObject({ error: "Unauthorized" });
        expectNothingWritten();
    });

    it.each(["MEMBER", "GUEST", null])("refuses the role %s", async (role) => {
        callerIs(role);
        expect(await act()).toMatchObject({
            error: expect.stringContaining("Forbidden: Only admins"),
        });
        expectNothingWritten();
    });
});

// Their own check runs before the write, so a removal or demotion can land
// between the two.
describe.each<[string, () => Promise<object>]>([
    ["createInvitationAction", () => createInvitationAction("w1")],
    [
        "updateWorkspaceAction",
        () => updateWorkspaceAction("w1", null, settings()),
    ],
])("%s, when the caller loses the role meanwhile", (_name, act) => {
    it("writes nothing", async () => {
        db.workspaceMember.findFirst
            .mockResolvedValueOnce({ id: "m-caller", role: "ADMIN" })
            .mockResolvedValueOnce(null);
        expect(await act()).toMatchObject({
            error: expect.stringContaining("Forbidden: Only admins"),
        });
        expect(db.workspaceMember.findFirst).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { workspaceId: "w1", userId: "u1", role: "ADMIN" },
            }),
        );
        expectNothingWritten();
    });

    it("checks again under the members lock", async () => {
        await act();
        expectLockedCheck();
    });
});

describe("createInvitationAction", () => {
    it("makes a link for one day, for a Member unless told otherwise", async () => {
        jest.useFakeTimers({ now: new Date("2026-05-01T10:00:00Z") });
        db.workspaceInvitation.create.mockImplementation(async ({ data }) => ({
            ...data,
            token: "tok",
        }));
        const made = await createInvitationAction("w1");
        jest.useRealTimers();
        expect(made).toEqual({
            success: true,
            data: { token: "tok", role: "MEMBER" },
        });
        expect(db.workspaceInvitation.create).toHaveBeenCalledWith({
            data: {
                workspaceId: "w1",
                createdById: "u1",
                role: "MEMBER",
                expiresAt: new Date("2026-05-02T10:00:00Z"),
            },
        });
    });

    it.each(["ADMIN", "owner", null])(
        "never makes a link for the role %s",
        async (role) => {
            expect(await createInvitationAction("w1", role)).toEqual({
                error: "Invites can grant Member or Guest",
            });
            expectNothingWritten();
        },
    );

    it("reports a failed write", async () => {
        db.workspaceInvitation.create.mockRejectedValue(new Error("down"));
        expect(await createInvitationAction("w1", "GUEST")).toEqual({
            error: "Failed to create invitation",
        });
    });
});

describe("createWorkspaceAction", () => {
    it("makes the creator its admin and opens it", async () => {
        db.workspace.create.mockResolvedValue({ id: "w9" });
        await expect(
            createWorkspaceAction(null, formData({ name: "  Pit wall " })),
        ).rejects.toThrow("REDIRECT:/w9");
        expect(db.workspace.create.mock.calls[0][0].data).toEqual({
            name: "Pit wall",
            members: { create: { userId: "u1", role: "ADMIN" } },
        });
        // The header's switcher lives in the shared layout.
        expect(revalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
    });

    it("keeps a bad name in the form and says what is wrong", async () => {
        expect(
            await createWorkspaceAction(null, formData({ name: "P" })),
        ).toEqual({
            success: false,
            error: "Name must be at least 2 characters",
            field: "name",
            sessionEnded: false,
            name: "P",
        });
        expect(db.workspace.create).not.toHaveBeenCalled();
    });

    it("asks a signed-out caller to log in", async () => {
        signOutSession();
        expect(
            await createWorkspaceAction(null, formData({ name: "Pit wall" })),
        ).toMatchObject({ sessionEnded: true, name: "Pit wall" });
        expect(db.workspace.create).not.toHaveBeenCalled();
    });

    it("ends the session of a deleted account", async () => {
        db.workspace.create.mockRejectedValue(prismaError("P2003"));
        expect(
            await createWorkspaceAction(null, formData({ name: "Pit wall" })),
        ).toMatchObject({ sessionEnded: true });
        expect(signOut).toHaveBeenCalledWith({ redirect: false });
    });

    it("keeps the session when the database fails", async () => {
        db.workspace.create.mockRejectedValue(new Error("down"));
        expect(
            await createWorkspaceAction(null, formData({ name: "Pit wall" })),
        ).toMatchObject({
            sessionEnded: false,
            field: null,
            error: expect.stringContaining("server problem"),
        });
        expect(signOut).not.toHaveBeenCalled();
    });
});

describe("deleteWorkspaceAction", () => {
    it("deletes the workspace, then its chat files, and leaves", async () => {
        await expect(deleteWorkspaceAction("w1")).rejects.toThrow(
            "REDIRECT:/dashboard",
        );
        expect(db.workspace.delete).toHaveBeenCalledWith({
            where: { id: "w1" },
        });
        expect(deleteUploadFolder).toHaveBeenCalledWith(["chat", "w1"]);
        expect(deleteUploadFolder).toHaveBeenCalledWith(["documents", "w1"]);
        expect(revalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
    });

    it("keeps the files when the workspace could not be deleted", async () => {
        db.workspace.delete.mockRejectedValue(new Error("down"));
        expect(await deleteWorkspaceAction("w1")).toEqual({
            error: "Failed to delete workspace",
        });
        expect(deleteUploadFolder).not.toHaveBeenCalled();
    });
});

describe("updateWorkspaceAction", () => {
    it("saves both settings and refreshes every page that shows them", async () => {
        expect(await updateWorkspaceAction("w1", null, settings())).toEqual({
            success: true,
        });
        expect(db.workspace.update).toHaveBeenCalledWith({
            where: { id: "w1" },
            data: { name: "Pit wall", visibility: "PUBLIC" },
        });
        expect(revalidatePath).toHaveBeenCalledWith("/w1", "layout");
        expect(revalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
    });

    it.each([
        [{ name: "P", visibility: "PUBLIC" }, "name", "PUBLIC"],
        [{ name: "Pit wall", visibility: "SECRET" }, null, null],
    ])("refuses %j and keeps what was typed", async (typed, field, kept) => {
        expect(
            await updateWorkspaceAction("w1", null, formData(typed)),
        ).toMatchObject({
            success: false,
            field,
            values: { name: typed.name, visibility: kept },
        });
        expectNothingWritten();
    });

    it("reports a failed write", async () => {
        db.workspace.update.mockRejectedValue(new Error("down"));
        expect(
            await updateWorkspaceAction("w1", null, settings()),
        ).toMatchObject({ error: "Failed to update workspace" });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe.each<[string, () => Promise<object>, string]>([
    [
        "removeMemberAction",
        () => removeMemberAction("w1", "m2"),
        "Failed to remove member",
    ],
    [
        "updateMemberRoleAction",
        () =>
            updateMemberRoleAction({
                workspaceId: "w1",
                memberId: "m2",
                role: "GUEST",
            }),
        "Failed to change the role",
    ],
])("%s", (_name, act, failure) => {
    it.each([
        ["themselves", { workspaceId: "w1", userId: "u1", role: "ADMIN" }],
        [
            "a member of another workspace",
            { workspaceId: "w2", userId: "u2", role: "MEMBER" },
        ],
        ["someone who has left", null],
    ])("refuses %s", async (_who, member) => {
        db.workspaceMember.findUnique.mockResolvedValue(member);
        expect(await act()).toEqual(
            expect.objectContaining({ error: expect.any(String) }),
        );
        expectNothingWritten();
    });

    it("refuses an admin who was demoted a moment ago", async () => {
        db.workspaceMember.findFirst
            .mockResolvedValueOnce({ id: "m-caller", role: "ADMIN" })
            .mockResolvedValueOnce(null);
        expect(await act()).toMatchObject({
            error: expect.stringContaining("Forbidden"),
        });
        expectNothingWritten();
    });

    it("asks for a retry when two admins act on each other at once", async () => {
        db.$transaction.mockRejectedValue(prismaError("P2034"));
        expect(await act()).toMatchObject({ error: CONFLICT_ERROR });
    });

    // Without it, two admins acting on each other could leave none.
    it("checks again under the members lock", async () => {
        await act();
        expectLockedCheck();
    });

    it("reports any other failure", async () => {
        db.$transaction.mockRejectedValue(new Error("down"));
        expect(await act()).toMatchObject({ error: failure });
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("refreshes every page that depends on the role", async () => {
        expect(await act()).toEqual({ success: true });
        expect(revalidatePath).toHaveBeenCalledWith("/w1", "layout");
        expect(revalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
    });
});

it.each(["GUEST", "ADMIN"])(
    "gives the other person, not the caller, the role %s",
    async (role) => {
        await updateMemberRoleAction({
            workspaceId: "w1",
            memberId: "m2",
            role,
        });
        expect(db.workspaceMember.update.mock.calls).toEqual([
            [{ where: { id: "m2" }, data: { role } }],
        ]);
    },
);

it("removes the other person, not the caller", async () => {
    await removeMemberAction("w1", "m2");
    expect(db.workspaceMember.delete.mock.calls).toEqual([
        [{ where: { id: "m2" } }],
    ]);
});

it("refuses a role that does not exist", async () => {
    expect(
        await updateMemberRoleAction({
            workspaceId: "w1",
            memberId: "m2",
            role: "OWNER",
        }),
    ).toMatchObject({ success: false });
    expectNothingWritten();
});

describe("joinWorkspaceAction", () => {
    const link = (overrides: object = {}) =>
        db.workspaceInvitation.findUnique.mockResolvedValue({
            id: "i1",
            workspaceId: "w1",
            role: "MEMBER",
            usedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
            ...overrides,
        });

    afterEach(() => {
        expect(db.workspaceMember.create).not.toHaveBeenCalled();
    });

    it("refuses a signed-out visitor", async () => {
        signOutSession();
        expect((await joinWorkspaceAction("t")).error).toContain("signed in");
    });

    it("refuses an expired link", async () => {
        link({ expiresAt: new Date(0) });
        callerIs(null);
        expect(await joinWorkspaceAction("t")).toEqual({
            error: "This invitation link has expired",
        });
    });

    it("never makes anyone an admin", async () => {
        link({ role: "ADMIN" });
        callerIs("GUEST");
        expect(await joinWorkspaceAction("t")).toEqual({
            error: "Invalid invitation link",
        });
        expect(db.workspaceMember.updateMany).not.toHaveBeenCalled();
    });

    it("keeps the link when the role changed while joining", async () => {
        link();
        callerIs("GUEST");
        db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
        db.workspaceMember.updateMany.mockResolvedValue({ count: 0 });
        // A throw inside the transaction is what rolls the claim back.
        let rolledBack = false;
        db.$transaction.mockImplementation((run) =>
            run(db).catch((error: unknown) => {
                rolledBack = true;
                throw error;
            }),
        );
        expect((await joinWorkspaceAction("t")).error).toContain(
            "the link is still unused",
        );
        expect(rolledBack).toBe(true);
    });

    it("reports a failure", async () => {
        db.workspaceInvitation.findUnique.mockRejectedValue(new Error("down"));
        expect(await joinWorkspaceAction("t")).toEqual({
            error: "Failed to join workspace",
        });
    });
});
