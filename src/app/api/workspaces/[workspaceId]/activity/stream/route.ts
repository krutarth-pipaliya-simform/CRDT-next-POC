import { auth } from "@/features/auth/lib/auth";
import type { ActivityPayload } from "@/features/activity/types";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { activityBus } from "@/lib/activity-bus";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Long-lived stream: opt out of the platform's default invocation ceiling where supported
export const maxDuration = 300;

/** Comment frame interval that keeps proxies from closing an idle stream. */
const HEARTBEAT_INTERVAL_MS = 25_000;

function formatEvent(event: string, data: unknown): string {
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Server-Sent Events stream of one workspace's activity (FR-13), for anyone
 * who can open the workspace (guests of a public workspace included).
 *
 * Access is checked when the stream opens and again on every heartbeat: a
 * member removed from a private workspace gets a `revoked` frame and the
 * stream closes within one interval.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ workspaceId: string }> },
): Promise<Response> {
    const { workspaceId } = await params;
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
        return new Response("Unauthorized", { status: 401 });
    }
    if (!(await getWorkspaceRoleForUser(userId, workspaceId))) {
        return new Response("Forbidden", { status: 403 });
    }

    const encoder = new TextEncoder();
    let cleanup = () => {};

    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            let closed = false;

            const send = (chunk: string) => {
                if (closed) return;
                try {
                    controller.enqueue(encoder.encode(chunk));
                } catch {
                    // The reader went away without an abort; tear down here,
                    // or the subscription and the heartbeat would leak.
                    cleanup();
                }
            };

            const unsubscribe = activityBus.subscribe(
                workspaceId,
                (payload: ActivityPayload) => {
                    send(formatEvent("activity", payload));
                },
            );

            const heartbeat = setInterval(() => {
                send(`: heartbeat ${Date.now()}\n\n`);
                void getWorkspaceRoleForUser(userId, workspaceId).then(
                    (role) => {
                        if (role) return;
                        send(formatEvent("revoked", { workspaceId }));
                        cleanup();
                    },
                    () => {
                        // A failed check is not a revocation; the next
                        // heartbeat tries again.
                    },
                );
            }, HEARTBEAT_INTERVAL_MS);

            cleanup = () => {
                if (closed) return;
                closed = true;
                clearInterval(heartbeat);
                unsubscribe();
                try {
                    controller.close();
                } catch {
                    // Already closed by the runtime
                }
            };

            request.signal.addEventListener("abort", cleanup);

            // Flush an opening frame so EventSource fires `open` without waiting for traffic
            send(
                formatEvent("ready", {
                    workspaceId,
                    at: new Date().toISOString(),
                }),
            );

            if (request.signal.aborted) {
                cleanup();
            }
        },
        cancel() {
            cleanup();
        },
    });

    return new Response(stream, {
        headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            // Disable proxy buffering (nginx and friends) so events are not batched
            "X-Accel-Buffering": "no",
        },
    });
}
