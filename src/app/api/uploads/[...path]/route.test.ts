import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { readUpload } from "@/lib/upload-storage";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { GET } from "./route";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/upload-storage", () => ({
    ...jest.requireActual("@/lib/upload-storage"),
    readUpload: jest.fn(),
}));

const read = jest.mocked(readUpload);
const get = (path: string) =>
    GET(new Request(`http://app.test/api/uploads/${path}`), {
        params: Promise.resolve({ path: path.split("/") }),
    });

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
    read.mockResolvedValue(Buffer.from("bytes"));
    db.message.findFirst.mockResolvedValue({
        workspaceId: "w1",
        attachmentName: "plan.pdf",
        attachmentType: "application/pdf",
    });
});

/** Uploaded files can never run as a page of this app. */
function expectSandboxed(response: Response) {
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain(
        "sandbox",
    );
    expect(response.headers.get("content-security-policy")).toContain(
        "frame-ancestors 'self'",
    );
}

describe("pictures", () => {
    it.each([
        ["profiles/a.PNG", "image/png"],
        ["documents/a.svg", "image/svg+xml"],
        ["documents/w1/a.png", "image/png"],
        ["documents/a.html", "application/octet-stream"],
    ])("serves %s to anyone as %s", async (path, type) => {
        signOutSession();
        const response = await get(path);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe("bytes");
        expect(response.headers.get("content-type")).toBe(type);
        expect(response.headers.get("cache-control")).toContain("public");
        expectSandboxed(response);
    });

    it.each([
        "secrets/a.png",
        "profiles",
        "profiles/x/a.png",
        "documents/w1/x/a.png",
    ])("does not serve %s", async (path) => {
        expect((await get(path)).status).toBe(404);
        expect(read).not.toHaveBeenCalled();
    });

    it("answers 404 for a missing file", async () => {
        read.mockResolvedValue(null);
        expect((await get("profiles/a.png")).status).toBe(404);
    });
});

describe("chat files", () => {
    const FILE = "chat/w1/f.pdf";

    it("refuses a signed-out visitor before looking anything up", async () => {
        signOutSession();
        expect((await get(FILE)).status).toBe(401);
        expect(db.message.findFirst).not.toHaveBeenCalled();
    });

    it("hides the file from someone outside the workspace", async () => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(null);
        expect((await get(FILE)).status).toBe(404);
        expect(getWorkspaceRole).toHaveBeenCalledWith("w1");
        expect(read).not.toHaveBeenCalled();
    });

    it("does not serve a file no message in that workspace has", async () => {
        db.message.findFirst.mockResolvedValue(null);
        expect((await get(FILE)).status).toBe(404);
        expect(db.message.findFirst.mock.calls[0][0].where).toEqual({
            workspaceId: "w1",
            attachmentUrl: `/api/uploads/${FILE}`,
        });
        expect(read).not.toHaveBeenCalled();
    });

    it("answers 404 when the file is gone from the disk", async () => {
        read.mockResolvedValue(null);
        expect((await get(FILE)).status).toBe(404);
    });

    it("downloads a document, and is never kept by a shared cache", async () => {
        const response = await get(FILE);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/pdf");
        expect(response.headers.get("content-disposition")).toMatch(
            /^attachment; filename="plan\.pdf"/,
        );
        expect(response.headers.get("cache-control")).toBe("private, no-cache");
        expectSandboxed(response);
    });

    it("shows a picture in place", async () => {
        db.message.findFirst.mockResolvedValue({
            workspaceId: "w1",
            attachmentName: "me.png",
            attachmentType: "image/png",
        });
        expect((await get(FILE)).headers.get("content-disposition")).toMatch(
            /^inline;/,
        );
    });

    it("cannot be tricked by a file name into another header value", async () => {
        db.message.findFirst.mockResolvedValue({
            workspaceId: "w1",
            attachmentName: 'a"; x="é\r\n.pdf',
            attachmentType: null,
        });
        const response = await get(FILE);
        expect(response.headers.get("content-disposition")).toBe(
            "attachment; filename=\"a_; x=____.pdf\"; filename*=UTF-8''a%22%3B%20x%3D%22%C3%A9%0D%0A.pdf",
        );
        expect(response.headers.get("content-type")).toBe(
            "application/octet-stream",
        );
    });
});
