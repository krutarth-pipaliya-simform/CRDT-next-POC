import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { saveUpload } from "@/lib/upload-storage";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { uploadDocumentImageAction } from "./upload-document-image";

// Runs before the imports above: limits are fixed when their module loads.
jest.mock("@/lib/upload-rules", () => {
    process.env.BUILT_FOR_VERCEL = "1";
    return jest.requireActual("@/lib/upload-rules");
});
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

const upload = (bytes: number) => {
    const form = new FormData();
    form.set("workspaceId", "w1");
    form.set("userId", "u1");
    form.set(
        "file",
        new File(["GIF89a".padEnd(bytes)], "a.gif", { type: "image/gif" }),
    );
    return uploadDocumentImageAction(form);
};

it("takes images of up to 4 MB on Vercel, whatever the form let through", async () => {
    resetDb();
    db.workspace.findUnique.mockResolvedValue({ id: "w1" });
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    jest.mocked(saveUpload).mockResolvedValue("/api/uploads/documents/a.gif");

    await expect(upload(4 * 1024 * 1024 + 1)).resolves.toEqual({
        success: false,
        error: "File size exceeds 4MB limit",
    });
    expect(saveUpload).not.toHaveBeenCalled();

    await expect(upload(4 * 1024 * 1024)).resolves.toMatchObject({
        success: true,
    });
});
