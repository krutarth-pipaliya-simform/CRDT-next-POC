import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";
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

it("labels an unnamed member without any part of their email", async () => {
    signInAs("outsider");
    db.workspaceMember.findFirst.mockResolvedValue(null);
    db.workspace.findUnique.mockResolvedValue({ visibility: "PUBLIC" });
    db.task.findMany.mockResolvedValue([]);
    db.document.findMany.mockResolvedValue([]);
    db.message.findMany.mockResolvedValue([]);
    db.workspaceMember.findMany.mockResolvedValue([
        {
            id: "m2",
            joinedAt: new Date(0),
            user: { id: "user-1234", name: null, email: "secret@x.co" },
        },
    ]);

    const analytics = await getWorkspaceAnalytics("w1", "7d");

    expect(analytics?.assigneeOptions).toEqual([
        { memberId: "m2", name: "Unnamed member 1234" },
    ]);
    expect(JSON.stringify(analytics)).not.toContain("secret");
});
