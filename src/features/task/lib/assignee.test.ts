import { db, resetDb } from "@/test/mock-db";

import { isWorkspaceMember } from "./assignee";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

describe("isWorkspaceMember", () => {
    beforeEach(() => resetDb());

    it("looks the member up within the given workspace", async () => {
        db.workspaceMember.findFirst.mockResolvedValue({ id: "m1" });

        await expect(isWorkspaceMember("m1", "w1")).resolves.toBe(true);
        expect(db.workspaceMember.findFirst).toHaveBeenCalledWith({
            where: { id: "m1", workspaceId: "w1" },
            select: { id: true },
        });
    });

    it("is false for a member of another workspace", async () => {
        db.workspaceMember.findFirst.mockResolvedValue(null);

        await expect(isWorkspaceMember("m2", "w1")).resolves.toBe(false);
    });
});
