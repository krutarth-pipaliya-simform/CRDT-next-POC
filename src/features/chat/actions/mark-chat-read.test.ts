import { markChatReadAction } from "@/features/chat/actions/mark-chat-read";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));

it("moves nobody's cursor from a page someone else opened", async () => {
    resetDb();
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    signInAs("ben");
    expect(
        await markChatReadAction({
            workspaceId: "w1",
            userId: "u1",
            messageId: "m1",
        }),
    ).toMatchObject({ success: false });
    expect(db.message.findFirst).not.toHaveBeenCalled();
});
