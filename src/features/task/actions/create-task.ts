"use server";

import { auth } from "@/features/auth/lib/auth";
import { createTaskSchema } from "@/schemas/task";

import { createTaskForUser } from "../lib/create-task";
import type { TaskWithAssignee } from "../types";

export type CreateTaskResult =
    | { success: true; data: TaskWithAssignee }
    | { success: false; error: string };

export async function createTaskAction(
    input: unknown,
): Promise<CreateTaskResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    const rawData =
        input instanceof FormData ? Object.fromEntries(input.entries()) : input;

    const validated = createTaskSchema.safeParse(rawData);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const outcome = await createTaskForUser(session.user.id, validated.data);
    return outcome.success
        ? { success: true, data: outcome.data }
        : { success: false, error: outcome.error };
}
