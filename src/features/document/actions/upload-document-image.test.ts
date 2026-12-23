import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { saveUpload } from "@/lib/upload-storage";
import { signInAs } from "@/test/mock-auth";

import { uploadDocumentImageAction } from "./upload-document-image";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/upload-storage", () => ({ saveUpload: jest.fn() }));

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
