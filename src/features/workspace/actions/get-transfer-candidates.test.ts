import { getTransferCandidatesAction } from "@/features/workspace/actions/get-transfer-candidates";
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

describe("getTransferCandidatesAction", () => {
    it("refuses a visitor of a public workspace who has not joined", async () => {
        signInAs("outsider");
        db.workspaceMember.findFirst.mockResolvedValue(null);
        db.workspace.findUnique.mockResolvedValue({ visibility: "PUBLIC" });
        db.workspaceMember.findMany.mockResolvedValue([]);

        await expect(getTransferCandidatesAction("w1")).resolves.toEqual({
            success: false,
            error: "Only an admin can choose a new admin",
        });
        expect(db.workspaceMember.findMany).not.toHaveBeenCalled();
    });

    it.each(["MEMBER", "GUEST"])("refuses a %s", async (role) => {
        signInAs("u1");
        db.workspaceMember.findFirst.mockResolvedValue({ role });

        const result = await getTransferCandidatesAction("w1");
        expect(result.success).toBe(false);
        expect(db.workspaceMember.findMany).not.toHaveBeenCalled();
    });

    it("lists the other members for an admin", async () => {
        signInAs("u1");
        db.workspaceMember.findFirst.mockResolvedValue({ role: "ADMIN" });
        db.workspaceMember.findMany.mockResolvedValue([]);

        await expect(getTransferCandidatesAction("w1")).resolves.toEqual({
            success: true,
            data: [],
        });
    });
});
