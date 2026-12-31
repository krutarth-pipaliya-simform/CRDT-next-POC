import { markChatReadAction } from "@/features/chat/actions/mark-chat-read";
import { sendMessageAction } from "@/features/chat/actions/send-message";
import { notify } from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { UploadsNotConfiguredError } from "@/lib/upload-rules";
import { deleteUpload, saveUpload } from "@/lib/upload-storage";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";
import { prismaError } from "@/test/prisma-error";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));
jest.mock("@/lib/upload-storage", () => ({
    saveUpload: jest.fn(),
    deleteUpload: jest.fn(),
}));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

beforeEach(() => {
    resetDb();
    jest.spyOn(console, "error").mockImplementation(() => {});
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    jest.mocked(notify).mockReset();
    jest.mocked(saveUpload)
        .mockReset()
        .mockResolvedValue("/api/uploads/chat/w1/stored.png");
    db.workspaceMember.findMany.mockResolvedValue([
        { userId: "u1", user: { name: "Ada", email: null } },
        { userId: "u2", user: { name: "Ben", email: null } },
    ]);
    db.message.create.mockImplementation(async ({ data }) => ({
        attachmentUrl: null,
        attachmentName: null,
        attachmentType: null,
        attachmentSize: null,
        ...data,
        id: data.id ?? "m1",
        createdAt: new Date(0),
        author: { id: "u1", name: "Ada", image: null },
    }));
});

describe("sendMessageAction", () => {
    const send = (body = "hello", file?: File) => {
        const form = new FormData();
        form.set("workspaceId", "w1");
        form.set("userId", "u1");
        form.set("body", body);
        if (file) form.set("file", file);
        return sendMessageAction(form);
    };
    const png = (bytes = PNG) =>
        new File([new Uint8Array(bytes)], "me.png", { type: "image/png" });

    function expectNothingStored() {
        expect(db.message.create).not.toHaveBeenCalled();
        expect(saveUpload).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    }

    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect(await send()).toMatchObject({
            error: expect.stringContaining("Log in again"),
        });
        expectNothingStored();
    });

    it.each(["GUEST" as const, null])("refuses the role %s", async (role) => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(role);
        expect(await send("hello", png())).toMatchObject({
            error: expect.stringContaining("do not have permission"),
        });
        expectNothingStored();
    });

    it("refuses an empty message", async () => {
        expect(await send("  ")).toMatchObject({
            error: "Message cannot be empty",
        });
        expectNothingStored();
    });

    it("stores the text in this workspace, under the caller", async () => {
        expect(await send(" hello ")).toMatchObject({
            success: true,
            data: { body: "hello" },
        });
        expect(db.message.create.mock.calls[0][0].data).toMatchObject({
            workspaceId: "w1",
            authorId: "u1",
            body: "hello",
        });
    });

    it("shares a file on its own, under a name nobody can guess", async () => {
        expect(await send("", png())).toMatchObject({
            success: true,
            data: {
                attachment: {
                    url: "/api/uploads/chat/w1/stored.png",
                    name: "me.png",
                    type: "image/png",
                    size: PNG.length,
                },
            },
        });
        expect(db.message.create.mock.calls[0][0].data).toMatchObject({
            workspaceId: "w1",
            attachmentUrl: "/api/uploads/chat/w1/stored.png",
            attachmentName: "me.png",
            attachmentType: "image/png",
            attachmentSize: PNG.length,
        });
        const [folder, workspace, name] =
            jest.mocked(saveUpload).mock.calls[0][0];
        expect([folder, workspace]).toEqual(["chat", "w1"]);
        expect(name).toMatch(/^[0-9a-f-]{36}\.png$/);
        expect(notify).not.toHaveBeenCalled();
    });

    it("refuses a file whose bytes are not what its name says", async () => {
        expect(await send("", png([0x4d, 0x5a, 0, 0]))).toMatchObject({
            error: expect.stringContaining("not a valid .png file"),
        });
        expectNothingStored();
    });

    it("sends nothing when the file cannot be stored", async () => {
        jest.mocked(saveUpload).mockRejectedValue(new Error("disk full"));
        expect(await send("look", png())).toMatchObject({
            error: expect.stringContaining("could not be saved"),
        });
        expect(db.message.create).not.toHaveBeenCalled();
    });

    it("says so when this server has nowhere to keep files", async () => {
        jest.mocked(saveUpload).mockRejectedValue(
            new UploadsNotConfiguredError(),
        );
        expect(await send("look", png())).toMatchObject({
            error: expect.stringContaining("not set up on this server"),
        });
        expect(db.message.create).not.toHaveBeenCalled();
    });

    it("deletes the file when its message cannot be stored", async () => {
        db.message.create.mockRejectedValue(new Error("down"));
        expect((await send("look", png())).success).toBe(false);
        expect(deleteUpload).toHaveBeenCalledWith(
            "/api/uploads/chat/w1/stored.png",
        );
    });

    it("tells who was mentioned, with a short preview, but not the author", async () => {
        await send(`@Ben @Ada ${"x".repeat(200)}`);
        const [sent] = jest.mocked(notify).mock.calls[0];
        expect(sent).toMatchObject({
            type: "MENTION",
            title: "Ada mentioned you in chat",
            href: "/w1/chat",
            recipientIds: ["u2"],
        });
        expect(sent.body).toHaveLength(141);
        expect(sent.workspaceId).toBe("w1");
        // Only members of this workspace can be mentioned.
        expect(db.workspaceMember.findMany.mock.calls[0][0].where).toEqual({
            workspaceId: "w1",
        });
    });

    it("stays sent when the mention could not be announced", async () => {
        db.workspaceMember.findMany.mockRejectedValue(new Error("down"));
        expect((await send("@Ben")).success).toBe(true);
    });
});

describe("markChatReadAction", () => {
    const at = (ms: number) => new Date(ms);
    const mark = () =>
        markChatReadAction({
            workspaceId: "w1",
            userId: "u1",
            messageId: "m1",
        });

    /** The caller's cursor, with the table's unique key. */
    let cursor: Date | null;
    beforeEach(() => {
        cursor = null;
        db.message.findFirst.mockResolvedValue({ createdAt: at(500) });
        db.chatReadCursor.updateMany.mockImplementation(
            async ({ where, data }) => {
                if (!cursor || cursor >= where.lastReadAt.lt) {
                    return { count: 0 };
                }
                cursor = data.lastReadAt;
                return { count: 1 };
            },
        );
        db.chatReadCursor.create.mockImplementation(async ({ data }) => {
            if (cursor) throw prismaError("P2002");
            cursor = data.lastReadAt;
        });
        db.chatReadCursor.findUniqueOrThrow.mockImplementation(async () => ({
            lastReadAt: cursor,
            user: { id: "u1", name: "Ada", image: null },
        }));
    });

    it.each([
        ["starts", null, 500],
        ["moves forward", 100, 500],
        ["never moves back", 900, 900],
    ])("%s", async (_name, before, after) => {
        cursor = before === null ? null : at(before);
        expect(await mark()).toEqual({
            success: true,
            data: {
                user: { id: "u1", name: "Ada", image: null },
                lastReadAt: at(after).toISOString(),
            },
        });
        expect(cursor).toEqual(at(after));
    });

    it("moves on when another tab made an older cursor meanwhile", async () => {
        db.chatReadCursor.create.mockImplementationOnce(async () => {
            cursor = at(100);
            throw prismaError("P2002");
        });
        await mark();
        expect(cursor).toEqual(at(500));
    });

    it("refuses a message of another channel", async () => {
        db.message.findFirst.mockResolvedValue(null);
        expect(await mark()).toMatchObject({
            error: expect.stringContaining("no longer in this channel"),
        });
        expect(db.message.findFirst.mock.calls[0][0].where).toEqual({
            id: "m1",
            workspaceId: "w1",
        });
        expect(cursor).toBeNull();
    });

    it.each(["GUEST" as const, null])("refuses the role %s", async (role) => {
        jest.mocked(getWorkspaceRole).mockResolvedValue(role);
        expect((await mark()).success).toBe(false);
        expect(cursor).toBeNull();
    });

    it("refuses a signed-out caller, and input without a message", async () => {
        expect(
            (await markChatReadAction({ workspaceId: "w1", userId: "u1" }))
                .success,
        ).toBe(false);
        signOutSession();
        expect((await mark()).success).toBe(false);
        expect(db.message.findFirst).not.toHaveBeenCalled();
    });

    it("says when it failed", async () => {
        db.chatReadCursor.create.mockRejectedValue(new Error("down"));
        expect(await mark()).toEqual({
            success: false,
            error: "Failed to record read receipt",
        });
    });
});
