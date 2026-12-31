import { getNotificationsForUser } from "@/features/notification/queries/get-notifications";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);

it("asks for the list and the counts in one repeatable-read transaction", async () => {
    resetDb();
    db.notification.findMany.mockResolvedValue([]);
    db.notification.groupBy.mockResolvedValue([
        { workspaceId: "w1", _count: { _all: 60 } },
        { workspaceId: "w2", _count: { _all: 2 } },
    ]);
    expect(await getNotificationsForUser("u1")).toEqual({
        notifications: [],
        unreadCount: 62,
        unreadByWorkspace: { w1: 60, w2: 2 },
    });
    // A mark-read between the two would be subtracted twice by the bell.
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Array), {
        isolationLevel: "RepeatableRead",
    });
});
