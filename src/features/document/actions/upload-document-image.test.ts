import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { UploadsNotConfiguredError } from "@/lib/upload-rules";
import { deleteUpload, saveUpload } from "@/lib/upload-storage";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { uploadDocumentImageAction } from "./upload-document-image";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/upload-storage", () => ({
    saveUpload: jest.fn(),
    deleteUpload: jest.fn(),
}));

beforeEach(() => {
    resetDb();
    db.workspace.findUnique.mockResolvedValue({ id: "w1" });
});

it.each([
    ["u1", true],
    ["ben", false],
])("with %s logged in, stores Ada's image: %s", async (loggedIn, stored) => {
    jest.mocked(saveUpload).mockReset().mockResolvedValue("/a.gif");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    signInAs(loggedIn);
    const form = new FormData();
    form.set("workspaceId", "w1");
    form.set("userId", "u1");
    form.set("file", new File(["GIF89a"], "a.gif", { type: "image/gif" }));

    expect(await uploadDocumentImageAction(form)).toMatchObject({
        success: stored,
    });
    expect(saveUpload).toHaveBeenCalledTimes(stored ? 1 : 0);
});

const upload = (type: string, content = "GIF89a", workspaceId = "w1") => {
    const form = new FormData();
    form.set("workspaceId", workspaceId);
    form.set("userId", "u1");
    form.set("file", new File([content], "../me.exe", { type }));
    return uploadDocumentImageAction(form);
};

describe("an image from the page's own user", () => {
    beforeEach(() => {
        signInAs("u1");
        jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
        jest.mocked(saveUpload)
            .mockReset()
            .mockResolvedValue("/api/uploads/documents/a.gif");
    });

    it("says so when this server has nowhere to keep files", async () => {
        jest.mocked(saveUpload).mockRejectedValue(
            new UploadsNotConfiguredError(),
        );
        expect(await upload("image/gif")).toEqual({
            success: false,
            error: expect.stringContaining("not set up on this server"),
        });
    });

    it("keeps no file when the workspace was deleted meanwhile", async () => {
        db.workspace.findUnique.mockResolvedValue(null);
        expect(await upload("image/gif")).toEqual({
            success: false,
            error: "This workspace no longer exists",
        });
        expect(deleteUpload).toHaveBeenCalledWith(
            "/api/uploads/documents/a.gif",
        );
    });

    it("is stored as sent, named by its type and not by the file", async () => {
        expect(await upload("image/gif")).toEqual({
            success: true,
            data: {
                url: "/api/uploads/documents/a.gif",
                receipt: expect.any(String),
            },
        });
        const [[folder, workspaceId, name], bytes] =
            jest.mocked(saveUpload).mock.calls[0];
        expect(folder).toBe("documents");
        expect(workspaceId).toBe("w1");
        // A random UUID: the served address is the image's only protection.
        expect(name).toMatch(
            /^doc-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.gif$/,
        );
        expect(Buffer.from(bytes).toString()).toBe("GIF89a");
    });

    it.each(["GUEST" as const, null])("refuses the role %s", async (role) => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(role);
        expect((await upload("image/gif")).success).toBe(false);
        expect(getWorkspaceRole).toHaveBeenCalledWith("w1");
        expect(saveUpload).not.toHaveBeenCalled();
    });

    it.each([
        ["another type", "text/html", "<p>"],
        ["bytes of another type", "image/png", "GIF89a"],
        ["an empty file", "image/gif", ""],
        ["over 5 MB", "image/gif", "GIF89a".padEnd(5 * 1024 * 1024 + 1)],
    ])("is refused when it is %s", async (_name, type, content) => {
        expect((await upload(type, content)).success).toBe(false);
        expect(saveUpload).not.toHaveBeenCalled();
    });
});
