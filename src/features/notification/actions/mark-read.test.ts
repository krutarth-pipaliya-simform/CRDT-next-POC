import { markAllNotificationsReadAction } from "@/features/notification/actions/mark-all-notifications-read";
import { markNotificationReadAction } from "@/features/notification/actions/mark-notification-read";
import { reportError } from "@/lib/report-error";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);

beforeEach(() => {
    resetDb();
    db.notification.count.mockResolvedValue(3);
});

describe.each([
    [
        "one",
        (userId: string) =>
            markNotificationReadAction({ notificationId: "n1", userId }),
    ],
    ["all", (userId: string) => markAllNotificationsReadAction({ userId })],
])("marking %s read", (_name, mark) => {
    it("answers with the caller's count", async () => {
        signInAs("u1");
        expect(await mark("u1")).toEqual({
            success: true,
            data: { unreadCount: 3 },
        });
        expect(reportError).not.toHaveBeenCalled();
    });

    it("reports a database failure once", async () => {
        signInAs("u1");
        db.notification.updateMany.mockRejectedValue(new Error("db down"));
        expect((await mark("u1")).success).toBe(false);
        expect(reportError).toHaveBeenCalledTimes(1);
    });

    it("does nothing for a page someone else opened", async () => {
        signInAs("u2");
        expect((await mark("u1")).success).toBe(false);
        expect(db.notification.updateMany).not.toHaveBeenCalled();
        expect(db.notification.count).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });
});
