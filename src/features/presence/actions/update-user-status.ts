"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import {
    updateUserStatusSchema,
    type UserStatusValue,
} from "@/schemas/presence";

export type UpdateUserStatusResult =
    | { success: true; data: { status: UserStatusValue } }
    | { success: false; error: string };

/**
 * Saves the caller's status (FR-12). Everything that shows it reads it from
 * the database while rendering, so the whole signed-in shell is revalidated;
 * open presence rooms pick it up from the re-rendered layout.
 */
export async function updateUserStatusAction(
    input: unknown,
): Promise<UpdateUserStatusResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const validated = updateUserStatusSchema.safeParse(input);
    if (!validated.success) {
        return { success: false, error: "Choose a status from the list." };
    }

    try {
        const user = await db.user.update({
            where: { id: session.user.id },
            data: {
                status: validated.data.status,
                statusChangedAt: new Date(),
            },
            select: { status: true },
        });
        revalidatePath("/", "layout");
        return { success: true, data: { status: user.status } };
    } catch (error) {
        reportError("Update user status error:", error);
        return { success: false, error: "Could not save your status." };
    }
}
