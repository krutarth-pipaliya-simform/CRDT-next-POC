import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { refreshMessagesAction } from "./refresh-messages";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));

const since = new Date(5).toISOString();
const ask = (over: object = {}) =>
    refreshMessagesAction({ workspaceId: "w1", userId: "u1", since, ...over });

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
    db.message.findMany.mockResolvedValue([]);
});

it("reads everything from the oldest message on screen, without emails", async () => {
    expect(await ask()).toEqual({ recent: [], confirmed: [] });
    const query = db.message.findMany.mock.calls[0][0];
    expect(query).toMatchObject({
        where: { workspaceId: "w1", createdAt: { gte: since } },
        take: 300,
    });
    expect(JSON.stringify(query.select)).not.toContain("email");
});

it("looks messages the room announced up in this workspace only", async () => {
    await ask({ unconfirmedIds: ["m1", "forged"] });
    expect(db.message.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
            where: { workspaceId: "w1", id: { in: ["m1", "forged"] } },
        }),
    );
    expect(
        JSON.stringify(db.message.findMany.mock.lastCall?.[0].select),
    ).not.toContain("email");
});

it("answers null, not an empty list, to those who may not read", async () => {
    expect(await ask({ since: "yesterday" })).toBeNull();
    expect(await ask({ userId: "u2" })).toBeNull();
    jest.mocked(getWorkspaceRole).mockResolvedValue(null);
    expect(await ask()).toBeNull();
    signOutSession();
    expect(await ask()).toBeNull();
    expect(db.message.findMany).not.toHaveBeenCalled();
});
