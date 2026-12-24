import { revalidatePath } from "next/cache";

import { markAllNotificationsReadAction } from "@/features/notification/actions/mark-all-notifications-read";
import { markNotificationReadAction } from "@/features/notification/actions/mark-notification-read";
import { reportError } from "@/lib/report-error";
import { signInAs, signOutSession } from "@/test/mock-auth";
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

describe.each<
    [string, (userId: string) => Promise<{ success: boolean }>, object]
>([
    [
        "one",
        (userId) =>
            markNotificationReadAction({ notificationId: "n1", userId }),
        { id: "n1" },
    ],
    ["all", (userId) => markAllNotificationsReadAction({ userId }), {}],
])("marking %s read", (_name, mark, only) => {
    it("marks the caller's own unread ones, and keeps when others were read", async () => {
        signInAs("u1");
        await mark("u1");
        expect(db.notification.updateMany.mock.calls).toEqual([
            [
                {
                    where: { ...only, recipientId: "u1", readAt: null },
                    data: { readAt: expect.any(Date) },
                },
            ],
        ]);
    });

    it("refuses a signed-out caller", async () => {
        signOutSession();
        expect(await mark("u1")).toEqual({
            success: false,
            error: "Unauthorized",
        });
        expect(db.notification.updateMany).not.toHaveBeenCalled();
    });

    it("answers with the caller's count", async () => {
        signInAs("u1");
        expect(await mark("u1")).toEqual({
            success: true,
            data: { unreadCount: 3 },
        });
        expect(db.notification.count).toHaveBeenCalledWith({
            where: { recipientId: "u1", readAt: null },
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

it("marks one workspace's read, and refreshes its activity page", async () => {
    signInAs("u1");
    await markAllNotificationsReadAction({ userId: "u1", workspaceId: "w1" });
    expect(db.notification.updateMany.mock.calls[0][0].where).toEqual({
        recipientId: "u1",
        readAt: null,
        workspaceId: "w1",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/w1/activity");
});
