import { getNotificationsForUser } from "@/features/notification/queries/get-notifications";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);

it("reads the list and the count from one snapshot", async () => {
    resetDb();
    db.notification.findMany.mockResolvedValue([]);
    db.notification.count.mockResolvedValue(2);
    expect(await getNotificationsForUser("u1")).toEqual({
        notifications: [],
        unreadCount: 2,
    });
    // A mark-read between the two would be subtracted twice by the bell.
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Array), {
        isolationLevel: "RepeatableRead",
    });
});
