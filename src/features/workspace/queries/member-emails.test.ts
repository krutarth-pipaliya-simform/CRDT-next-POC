import { getWorkspaceMembers } from "@/features/workspace/queries/get-workspace-members";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { getWorkspacesForUser } from "@/features/workspace/queries/get-workspaces";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/session", () => ({ requireUserId: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));

beforeEach(() => {
    resetDb();
    auth.mockReset();
});

const owner = {
    id: "m1",
    userId: "owner",
    workspaceId: "w1",
    role: "ADMIN",
    user: { id: "owner", name: "Ada", email: "ada@x.co", image: null },
};
const unnamed = {
    id: "m2",
    userId: "user-1234",
    workspaceId: "w1",
    role: "MEMBER",
    user: { id: "user-1234", name: null, email: "secret@x.co", image: null },
};

/** `userId` opens the public workspace, as a member only when listed. */
function visit(userId: string, membership: { role: string } | null) {
    signInAs(userId);
    db.workspaceMember.findFirst.mockResolvedValue(membership);
    db.workspace.findUnique.mockResolvedValue({
        id: "w1",
        visibility: "PUBLIC",
        members: [owner, unnamed],
    });
}

describe("getWorkspace", () => {
    it("hides members' emails from a visitor of a public workspace", async () => {
        visit("outsider", null);
        const workspace = await getWorkspace("w1");
        expect(workspace?.members).toHaveLength(2);
        expect(JSON.stringify(workspace)).not.toContain("@x.co");
    });

    it.each(["MEMBER", "GUEST"])(
        "hides emails from a %s, who cannot manage members",
        async (role) => {
            visit("user-1234", { role });
            const workspace = await getWorkspace("w1");
            expect(JSON.stringify(workspace)).not.toContain("@x.co");
        },
    );

    it("keeps emails for an admin", async () => {
        visit("owner", { role: "ADMIN" });
        const workspace = await getWorkspace("w1");
        expect(workspace?.members[0]?.user.email).toBe("ada@x.co");
    });
});

describe("getWorkspacesForUser", () => {
    it("labels people on dashboard cards without asking for emails", async () => {
        db.workspace.findMany.mockResolvedValue([
            {
                id: "w1",
                members: [
                    {
                        role: "MEMBER",
                        userId: "user-1234",
                        user: { name: null, image: null },
                    },
                ],
            },
        ]);
        const [workspace] = await getWorkspacesForUser("u1");
        expect(workspace?.members[0]?.user.name).toBe("Unnamed member 1234");
        expect(JSON.stringify(db.workspace.findMany.mock.calls)).not.toContain(
            "email",
        );
    });
});

describe("getWorkspaceMembers", () => {
    it("never selects an email and labels unnamed people", async () => {
        visit("outsider", null);
        db.workspaceMember.findMany.mockResolvedValue([
            {
                id: "m2",
                role: "MEMBER",
                user: { id: "user-1234", name: null, image: null },
            },
        ]);

        await expect(getWorkspaceMembers("w1")).resolves.toEqual([
            {
                id: "m2",
                role: "MEMBER",
                user: {
                    id: "user-1234",
                    name: "Unnamed member 1234",
                    image: null,
                },
            },
        ]);
        expect(
            JSON.stringify(db.workspaceMember.findMany.mock.calls),
        ).not.toContain("email");
    });
});
