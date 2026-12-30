"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { markAllNotificationsReadSchema } from "@/schemas/notification";

import { queryUnread, toUnreadCounts } from "../lib/unread-counts";
import type { UnreadCounts } from "../types";

/** The code `failed` is a server problem; without it the call was refused. */
export type MarkAllNotificationsReadResult =
    | { success: true; data: UnreadCounts }
    | { success: false; error: string; code?: "failed" };

export async function markAllNotificationsReadAction(
    input: unknown,
): Promise<MarkAllNotificationsReadResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = markAllNotificationsReadSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const recipientId = session.user.id;
    const { workspaceId } = validated.data;
    if (validated.data.userId !== recipientId) {
        return {
            success: false,
            error: "Someone else is logged in on this browser now",
        };
    }

    try {
        await db.notification.updateMany({
            where: {
                recipientId,
                readAt: null,
                ...(workspaceId ? { workspaceId } : {}),
            },
            data: { readAt: new Date() },
        });

        const unread = toUnreadCounts(await queryUnread(recipientId));

        if (workspaceId) {
            revalidatePath(`/${workspaceId}/activity`);
        }

        return { success: true, data: unread };
    } catch (error) {
        reportError("[notification] mark all read failed", error);
        return {
            success: false,
            error: "Failed to mark notifications as read",
            code: "failed",
        };
    }
}
