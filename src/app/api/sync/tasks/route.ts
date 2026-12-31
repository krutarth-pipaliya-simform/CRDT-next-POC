import { auth } from "@/features/auth/lib/auth";
import type { SyncTaskResponse } from "@/features/pwa/types";
import { createTaskForUser } from "@/features/task/lib/create-task";
import { isSameOriginRequest } from "@/lib/same-origin";
import { syncTaskSchema } from "@/schemas/task";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE = { FORBIDDEN: 403, INVALID: 400, FAILED: 500 } as const;

function reply(status: number, body: SyncTaskResponse): Response {
    return Response.json(body, {
        status,
        headers: { "Cache-Control": "no-store" },
    });
}

/**
 * Creates one task from a browser's offline outbox (FR-22). The service
 * worker calls it, so it answers with statuses and JSON, never a redirect:
 * `api/sync` is excluded from the `proxy.ts` matcher and this handler does
 * its own auth. What the worker does with each answer is decided in
 * `public/sw.js`.
 */
export async function POST(request: Request): Promise<Response> {
    if (!isSameOriginRequest(request)) {
        return reply(403, {
            success: false,
            code: "BAD_ORIGIN",
            error: "Cross-site requests are not accepted.",
        });
    }

    const session = await auth();
    if (!session?.user?.id) {
        return reply(401, {
            success: false,
            code: "SIGNED_OUT",
            error: "Sign in to send this task.",
        });
    }

    const body: unknown = await request.json().catch(() => null);
    const parsed = syncTaskSchema.safeParse(body);
    if (!parsed.success) {
        return reply(400, {
            success: false,
            code: "INVALID",
            error: parsed.error.issues[0]?.message ?? "Invalid task",
        });
    }

    const { userId, ...task } = parsed.data;
    // Written by someone else in this browser: it waits for them.
    if (userId !== session.user.id) {
        return reply(409, {
            success: false,
            code: "WRONG_ACCOUNT",
            error: "This task was written by another account.",
        });
    }

    const outcome = await createTaskForUser(session.user.id, task);
    if (!outcome.success) {
        return reply(STATUS_BY_CODE[outcome.code], {
            success: false,
            code: outcome.code,
            error: outcome.error,
        });
    }
    return reply(outcome.created ? 201 : 200, {
        success: true,
        taskId: outcome.data.id,
        created: outcome.created,
    });
}
