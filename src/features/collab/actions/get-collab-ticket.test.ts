import { auth } from "@/features/auth/lib/auth";
import { getUserProfile } from "@/features/auth/lib/current-user";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";

import { getCollabTicketAction } from "./get-collab-ticket";

jest.mock("@/features/auth/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/features/auth/lib/current-user", () => ({
    getUserProfile: jest.fn(),
}));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/db", () => ({ db: { document: { findFirst: jest.fn() } } }));

const mockAuth = auth as unknown as jest.Mock;
const mockProfile = getUserProfile as unknown as jest.Mock;
const mockRole = jest.mocked(getWorkspaceRole);
const mockDocument = db.document.findFirst as unknown as jest.Mock;
const target = { kind: "document", workspaceId: "w1", documentId: "d1" };

beforeEach(() => {
    mockAuth.mockResolvedValue({ user: { id: "u1" } });
    mockProfile.mockResolvedValue({ name: "Ada", image: null });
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

describe("the name in the ticket", () => {
    const nameIn = async (input: object) => {
        const result = await getCollabTicketAction(input);
        if (!result.success) throw new Error(result.error);
        const [payload] = result.data.token.split(".");
        return JSON.parse(Buffer.from(payload, "base64url").toString()).n;
    };

    it("is the one in the database, not the session's", async () => {
        mockAuth.mockResolvedValue({ user: { id: "u1", name: "Old name" } });
        expect(await nameIn(target)).toBe("Ada");
    });

    it("is a label for someone without a name", async () => {
        mockProfile.mockResolvedValue({ name: " ", image: null });
        expect(await nameIn(target)).toBe("Unnamed member u1");
    });

    it("is left out for a presence room, which shows none", async () => {
        const presence = { kind: "presence", workspaceId: "w1" };
        expect(await nameIn(presence)).toBeUndefined();
    });
});

it("throws, rather than refuses, when the check itself fails", async () => {
    mockRole.mockRejectedValue(new Error("database down"));
    await expect(getCollabTicketAction(target)).rejects.toThrow();
});

it("shortens the ticket by the time since the session was checked", async () => {
    mockAuth.mockResolvedValue({
        user: { id: "u1" },
        checkedAt: Date.now() - 50_000,
    });
    const result = await getCollabTicketAction(target);
    expect(result.success && result.data.lifetimeMs).toBeLessThanOrEqual(
        250_000,
    );
});
