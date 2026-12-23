import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import { getCollabTicketAction } from "./get-collab-ticket";

jest.mock("@/features/auth/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/db", () => ({ db: { document: { findFirst: jest.fn() } } }));

const mockAuth = auth as unknown as jest.Mock;
const mockRole = jest.mocked(getWorkspaceRole);
const mockDocument = db.document.findFirst as unknown as jest.Mock;
const target = { kind: "document", workspaceId: "w1", documentId: "d1" };

beforeEach(() => {
    mockAuth.mockResolvedValue({ user: { id: "u1" } });
    mockRole.mockResolvedValue("MEMBER");
    mockDocument.mockResolvedValue({ id: "d1" });
});

it.each([
    ["ADMIN", false],
    ["MEMBER", false],
    ["GUEST", true],
] as const)("gives %s a ticket with readOnly %s", async (role, readOnly) => {
    mockRole.mockResolvedValue(role);
    expect(await getCollabTicketAction(target)).toMatchObject({
        success: true,
        data: { readOnly, userId: "u1" },
    });
});

it.each([
    ["signed_out", () => mockAuth.mockResolvedValue(null)],
    ["forbidden", () => mockRole.mockResolvedValue(null)],
    ["deleted", () => mockDocument.mockResolvedValue(null)],
])("says %s when that is why", async (reason, arrange) => {
    arrange();
    expect(await getCollabTicketAction(target)).toMatchObject({
        success: false,
        reason,
    });
});

it("throws, rather than refuses, when the check itself fails", async () => {
    mockRole.mockRejectedValue(new Error("database down"));
    await expect(getCollabTicketAction(target)).rejects.toThrow();
});
