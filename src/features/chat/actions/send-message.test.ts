import { Prisma } from "@prisma/client";

import { sendMessageAction } from "@/features/chat/actions/send-message";
import { notify } from "@/features/notification/lib/notify";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { reportError } from "@/lib/report-error";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/notification/lib/notify", () => ({ notify: jest.fn() }));

const messageId = "0123456789abcdef0123456789abcdef";
const input = {
    workspaceId: "w1",
    userId: "u1",
    messageId,
    body: "@Ben hello",
};
const row = {
    id: messageId,
    body: "@Ben hello",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    attachmentUrl: null,
    attachmentName: null,
    attachmentType: null,
    attachmentSize: null,
    author: { id: "u1", name: "Ada", email: null, image: null },
};
const duplicate = new Prisma.PrismaClientKnownRequestError("Duplicate", {
    code: "P2002",
    clientVersion: "test",
});

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
    db.workspaceMember.findMany.mockResolvedValue([
        { userId: "u2", user: { name: "Ben", email: null } },
    ]);
});

it("posts nothing for a page someone else opened", async () => {
    signInAs("ben");
    expect(await sendMessageAction(input)).toMatchObject({
        success: false,
        code: "other_user",
    });
    expect(db.message.create).not.toHaveBeenCalled();
});

describe("sendMessageAction with a repeated messageId", () => {
    it("stores the row under the sender's id and notifies once", async () => {
        db.message.create.mockResolvedValue(row);
        const result = await sendMessageAction(input);
        expect(result).toMatchObject({
            success: true,
            data: { id: messageId },
        });
        expect(db.message.create.mock.calls[0]?.[0].data.id).toBe(messageId);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it("answers with the stored message, without notifying again", async () => {
        db.message.create.mockRejectedValue(duplicate);
        db.message.findFirst.mockResolvedValue(row);
        const result = await sendMessageAction(input);
        expect(result).toMatchObject({
            success: true,
            data: { id: messageId },
        });
        expect(db.message.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: messageId,
            workspaceId: "w1",
            authorId: "u1",
        });
        expect(notify).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it("fails when the id belongs to someone else's message", async () => {
        db.message.create.mockRejectedValue(duplicate);
        db.message.findFirst.mockResolvedValue(null);
        await expect(sendMessageAction(input)).resolves.toMatchObject({
            success: false,
        });
        expect(reportError).not.toHaveBeenCalled();
    });

    it("reports once when the stored message cannot be read back", async () => {
        db.message.create.mockRejectedValue(duplicate);
        db.message.findFirst.mockRejectedValue(new Error("db down"));
        await expect(sendMessageAction(input)).resolves.toMatchObject({
            success: false,
        });
        expect(reportError).toHaveBeenCalledTimes(1);
    });

    it("fails on any other database error without looking for a duplicate", async () => {
        db.message.create.mockRejectedValue(new Error("db down"));
        await expect(sendMessageAction(input)).resolves.toMatchObject({
            success: false,
        });
        expect(db.message.findFirst).not.toHaveBeenCalled();
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});
