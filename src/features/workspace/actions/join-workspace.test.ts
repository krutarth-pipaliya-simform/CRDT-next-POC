import { Prisma } from "@prisma/client";

import { notify } from "@/features/notification/lib/notify";
import { joinWorkspaceAction } from "@/features/workspace/actions/join-workspace";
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
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
    redirect: jest.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
    }),
}));

const GONE =
    "This invitation link is invalid or no longer exists. Ask your workspace admin for a new one.";

function outstandingLink(role: "MEMBER" | "GUEST") {
    return {
        id: "i1",
        workspaceId: "w1",
        role,
        usedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
    };
}

beforeEach(() => {
    resetDb();
    auth.mockReset();
    signInAs("u1");
    db.$transaction.mockImplementation((run) => run(db));
});

describe("joinWorkspaceAction", () => {
    it.each(["", "   ", undefined, { not: "" }])(
        "rejects a malformed token (%p) without a query",
        async (token) => {
            await expect(joinWorkspaceAction(token as string)).resolves.toEqual(
                { error: GONE },
            );
            expect(db.workspaceInvitation.findUnique).not.toHaveBeenCalled();
        },
    );

    it("says a revoked link no longer exists", async () => {
        db.workspaceInvitation.findUnique.mockResolvedValue(null);
        await expect(joinWorkspaceAction("t")).resolves.toEqual({
            error: GONE,
        });
    });

    it("announces a new member by the saved name", async () => {
        // The session keeps the name from the sign-in.
        auth.mockResolvedValue({ user: { id: "u1", name: "Old Name" } });
        db.user.findUnique.mockResolvedValue({ id: "u1", name: "New Name" });
        db.workspaceInvitation.findUnique.mockResolvedValue(
            outstandingLink("MEMBER"),
        );
        db.workspaceMember.findFirst.mockResolvedValue(null);
        db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
        await expect(joinWorkspaceAction("t")).rejects.toThrow("REDIRECT:/w1");
        expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
                title: "New Name joined the workspace",
            }),
        );
    });

    it("promotes a Guest through a Member link", async () => {
        db.workspaceInvitation.findUnique.mockResolvedValue(
            outstandingLink("MEMBER"),
        );
        db.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "GUEST",
        });
        db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
        db.workspaceMember.updateMany.mockResolvedValue({ count: 1 });

        const published = jest.fn();
        const stop = boardBus.subscribe("w1", published);
        await expect(joinWorkspaceAction("t")).rejects.toThrow("REDIRECT:/w1");
        stop();
        // Their open board then offers editing.
        expect(published.mock.calls).toEqual([[{ roleOf: "u1" }]]);
        expect(db.workspaceMember.updateMany).toHaveBeenCalledWith({
            where: { id: "m1", role: "GUEST" },
            data: { role: "MEMBER" },
        });
    });

    it("tells an open board that a visitor became a member", async () => {
        db.workspaceInvitation.findUnique.mockResolvedValue(
            outstandingLink("MEMBER"),
        );
        db.workspaceMember.findFirst.mockResolvedValue(null);
        db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
        const published = jest.fn();
        const stop = boardBus.subscribe("w1", published);
        await expect(joinWorkspaceAction("t")).rejects.toThrow("REDIRECT:/w1");
        stop();
        expect(published.mock.calls).toEqual([[{ roleOf: "u1" }]]);
    });

    it.each([
        ["a first join", null],
        ["a Guest being promoted", { id: "m1", role: "GUEST" }],
    ])(
        "claims the link only while unused and unexpired, for %s",
        async (_who, membership) => {
            db.workspaceInvitation.findUnique.mockResolvedValue(
                outstandingLink("MEMBER"),
            );
            db.workspaceMember.findFirst.mockResolvedValue(membership);
            db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
            db.workspaceMember.updateMany.mockResolvedValue({ count: 1 });
            const before = Date.now();
            await expect(joinWorkspaceAction("t")).rejects.toThrow("REDIRECT");

            const [claim] = db.workspaceInvitation.updateMany.mock.calls[0];
            expect(claim).toEqual({
                where: {
                    id: "i1",
                    usedAt: null,
                    expiresAt: { gt: expect.any(Date) },
                },
                data: { usedAt: expect.any(Date) },
            });
            expect(claim.where.expiresAt.gt.getTime()).toBeGreaterThanOrEqual(
                before,
            );
        },
    );

    it("gives a new member the role of the link", async () => {
        db.workspaceInvitation.findUnique.mockResolvedValue(
            outstandingLink("GUEST"),
        );
        db.workspaceMember.findFirst.mockResolvedValue(null);
        db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
        await expect(joinWorkspaceAction("t")).rejects.toThrow("REDIRECT:/w1");
        expect(db.workspaceMember.create).toHaveBeenCalledWith({
            data: { workspaceId: "w1", userId: "u1", role: "GUEST" },
        });
    });

    it("leaves a link for less access unused", async () => {
        db.workspaceInvitation.findUnique.mockResolvedValue(
            outstandingLink("GUEST"),
        );
        db.workspaceMember.findFirst.mockResolvedValue({
            id: "m1",
            role: "MEMBER",
        });

        const result = await joinWorkspaceAction("t");
        expect(result.error).toContain("still unused");
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    describe("when the link was already used", () => {
        const USED = { error: "This invitation link has already been used" };
        const used = (role: "MEMBER" | "GUEST") => ({
            ...outstandingLink(role),
            usedAt: new Date(),
        });

        it.each([
            ["MEMBER", "MEMBER"],
            ["GUEST", "GUEST"],
            ["GUEST", "MEMBER"],
        ] as const)(
            "takes someone in who has its access (%s link, %s)",
            async (linkRole, role) => {
                db.workspaceInvitation.findUnique.mockResolvedValue(
                    used(linkRole),
                );
                db.workspaceMember.findFirst.mockResolvedValue({
                    id: "m1",
                    role,
                });
                await expect(joinWorkspaceAction("t")).rejects.toThrow(
                    "REDIRECT:/w1",
                );
                expect(db.$transaction).not.toHaveBeenCalled();
            },
        );

        it.each([
            ["another or a removed person", null],
            ["someone demoted since", { id: "m1", role: "GUEST" }],
        ])("refuses %s", async (_who, membership) => {
            db.workspaceInvitation.findUnique.mockResolvedValue(used("MEMBER"));
            db.workspaceMember.findFirst.mockResolvedValue(membership);
            await expect(joinWorkspaceAction("t")).resolves.toEqual(USED);
            expect(db.$transaction).not.toHaveBeenCalled();
        });
    });

    describe.each([
        ["a Guest being promoted", { id: "m1", role: "GUEST" }],
        ["a first join", null],
    ])("when the claim is lost by %s", (_label, membership) => {
        beforeEach(() => {
            db.workspaceInvitation.findUnique.mockResolvedValueOnce(
                outstandingLink("MEMBER"),
            );
            db.workspaceMember.findFirst.mockResolvedValueOnce(membership);
            db.workspaceInvitation.updateMany.mockResolvedValue({ count: 0 });
        });

        it("succeeds if their other request already gave them the role", async () => {
            db.workspaceInvitation.findUnique.mockResolvedValue({
                usedAt: new Date(),
            });
            db.workspaceMember.findFirst.mockResolvedValue({ role: "MEMBER" });
            await expect(joinWorkspaceAction("t")).rejects.toThrow(
                "REDIRECT:/w1",
            );
        });

        it.each([
            [
                "used",
                { usedAt: new Date() },
                "This invitation link has already been used",
            ],
            ["expired", { usedAt: null }, "This invitation link has expired"],
            ["revoked", null, GONE],
        ])("says the link was %s", async (_reason, link, error) => {
            db.workspaceInvitation.findUnique.mockResolvedValue(link);
            db.workspaceMember.findFirst.mockResolvedValue(membership);
            await expect(joinWorkspaceAction("t")).resolves.toEqual({ error });
        });
    });

    describe("when another join of the same person wins the insert", () => {
        beforeEach(() => {
            db.workspaceInvitation.findUnique.mockResolvedValue(
                outstandingLink("MEMBER"),
            );
            db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
            db.workspaceMember.create.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("duplicate", {
                    code: "P2002",
                    clientVersion: "test",
                }),
            );
        });

        it("succeeds if that gave them the access", async () => {
            db.workspaceMember.findFirst
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ role: "MEMBER" });
            await expect(joinWorkspaceAction("t")).rejects.toThrow(
                "REDIRECT:/w1",
            );
        });

        it("asks for a retry, not a new link, if it gave them less", async () => {
            db.workspaceMember.findFirst
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ role: "GUEST" });
            await expect(joinWorkspaceAction("t")).resolves.toEqual({
                error: expect.stringContaining("the link is still unused"),
            });
        });
    });
});
