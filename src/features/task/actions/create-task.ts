"use server";

import { auth } from "@/features/auth/lib/auth";
import { createTaskFromPageSchema } from "@/schemas/task";

import { createTaskForUser } from "../lib/create-task";
import {
    TASK_OTHER_USER,
    type TaskWithAssignee,
    type TaskWriteFailure,
} from "../types";

export type CreateTaskResult =
    { success: true; data: TaskWithAssignee } | TaskWriteFailure;

export async function createTaskAction(
    input: unknown,
): Promise<CreateTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const rawData =
        input instanceof FormData ? Object.fromEntries(input.entries()) : input;

    const validated = createTaskFromPageSchema.safeParse(rawData);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const { userId, ...task } = validated.data;
    if (userId !== session.user.id) return TASK_OTHER_USER;

    const outcome = await createTaskForUser(session.user.id, task);
    return outcome.success
        ? { success: true, data: outcome.data }
        : { success: false, error: outcome.error };
}
