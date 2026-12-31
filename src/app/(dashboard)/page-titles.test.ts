import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getDocumentTitle } from "@/features/document/queries/get-document-title";
import { getWorkspaceName } from "@/features/workspace/queries/get-workspace-name";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));

beforeEach(() => {
    resetDb();
    db.workspace.findUnique.mockResolvedValue({ name: "Secret plans" });
    db.document.findFirst.mockResolvedValue({ title: "Merger" });
});

it("names the workspace and document for whoever can open them", async () => {
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
    expect(await getWorkspaceName("w1")).toBe("Secret plans");
    expect(await getDocumentTitle("w1", "d1")).toBe("Merger");
    expect(db.document.findFirst.mock.calls[0][0].where).toEqual({
        id: "d1",
        workspaceId: "w1",
    });
});

it("reads neither name for someone without access", async () => {
    jest.mocked(getWorkspaceRole).mockResolvedValue(null);
    expect(await getWorkspaceName("w1")).toBeNull();
    expect(await getDocumentTitle("w1", "d1")).toBeNull();
    expect(db.workspace.findUnique).not.toHaveBeenCalled();
    expect(db.document.findFirst).not.toHaveBeenCalled();
});
