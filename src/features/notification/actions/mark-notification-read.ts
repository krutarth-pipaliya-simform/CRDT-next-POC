"use server";

import { auth } from "@/features/auth/lib/auth";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { markNotificationReadSchema } from "@/schemas/notification";

import { queryUnread, toUnreadCounts } from "../lib/unread-counts";
import type { UnreadCounts } from "../types";

/** The code `failed` is a server problem; without it the call was refused. */
export type MarkNotificationReadResult =
    | { success: true; data: UnreadCounts }
    | { success: false; error: string; code?: "failed" };

export async function markNotificationReadAction(
    input: unknown,
): Promise<MarkNotificationReadResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = markNotificationReadSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const recipientId = session.user.id;
    if (validated.data.userId !== recipientId) {
        return {
            success: false,
            error: "Someone else is logged in on this browser now",
        };
    }

    try {
        // Scoping the update by recipientId makes a foreign notification a no-op, not an error
        await db.notification.updateMany({
            where: {
                id: validated.data.notificationId,
                recipientId,
                readAt: null,
            },
            data: { readAt: new Date() },
        });

        const unread = toUnreadCounts(await queryUnread(recipientId));

        return { success: true, data: unread };
    } catch (error) {
        reportError("[notification] mark read failed", error);
        return {
            success: false,
            error: "Failed to mark notification as read",
            code: "failed",
        };
    }
}
