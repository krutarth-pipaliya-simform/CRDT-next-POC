import { Prisma } from "@prisma/client";

import { notify } from "@/features/notification/lib/notify";
import { joinPublicWorkspaceAction } from "@/features/workspace/actions/join-public-workspace";
import { boardBus } from "@/lib/board-bus";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/activity/lib/record-activity", () => ({
    recordActivity: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

beforeEach(() => {
    resetDb();
    auth.mockReset();
    jest.mocked(notify).mockClear();
    signInAs("u1");
    db.workspace.findUnique.mockResolvedValue({
        id: "w1",
        visibility: "PUBLIC",
        members: [],
    });
});

describe("joinPublicWorkspaceAction", () => {
    it("announces a new member", async () => {
        db.workspaceMember.create.mockResolvedValue({});
        // The session keeps the name from the sign-in.
        auth.mockResolvedValue({ user: { id: "u1", name: "Old Name" } });
        db.user.findUnique.mockResolvedValue({ id: "u1", name: "New Name" });
        const published = jest.fn();
        const stop = boardBus.subscribe("w1", published);
        await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
            success: true,
        });
        stop();
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
                title: "New Name joined the workspace",
            }),
        );
        // A board they opened as a visitor then offers editing.
        expect(published.mock.calls).toEqual([[{ roleOf: "u1" }]]);
    });

    it("treats losing a double submit as already joined, without a second announcement", async () => {
        db.workspaceMember.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("duplicate", {
                code: "P2002",
                clientVersion: "test",
            }),
        );
        await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
            success: true,
        });
        expect(notify).not.toHaveBeenCalled();
    });

    it.each(["MEMBER", "ADMIN"])(
        "leaves an existing %s alone",
        async (role) => {
            db.workspace.findUnique.mockResolvedValue({
                id: "w1",
                visibility: "PUBLIC",
                members: [{ role }],
            });
            await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
                success: true,
            });
            expect(db.workspaceMember.create).not.toHaveBeenCalled();
        },
    );

    it("tells a guest they are already in, and does not promote them", async () => {
        db.workspace.findUnique.mockResolvedValue({
            id: "w1",
            visibility: "PUBLIC",
            members: [{ role: "GUEST" }],
        });
        await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
            error: expect.stringContaining("already a guest"),
        });
        expect(db.workspaceMember.create).not.toHaveBeenCalled();
        expect(db.workspaceMember.update).not.toHaveBeenCalled();
        expect(db.workspaceMember.updateMany).not.toHaveBeenCalled();
    });

    it("says so too when a guest link won the race", async () => {
        db.workspaceMember.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("duplicate", {
                code: "P2002",
                clientVersion: "test",
            }),
        );
        db.workspaceMember.findFirst.mockResolvedValue({ role: "GUEST" });
        await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
            error: expect.stringContaining("already a guest"),
        });
    });

    it("reports any other failure", async () => {
        db.workspaceMember.create.mockRejectedValue(new Error("down"));
        await expect(joinPublicWorkspaceAction("w1")).resolves.toEqual({
            error: "Failed to join workspace",
        });
    });
});
