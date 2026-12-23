import { auth } from "@/features/auth/lib/auth";
import { getActivityEventsForUser } from "@/features/activity/queries/get-activity-events";
import type { ActivityPayload } from "@/features/activity/types";
import { subscribeBoardFeed } from "@/features/task/lib/board-feed";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { activityBus } from "@/lib/activity-bus";
import { createSseResponse } from "@/lib/sse-stream";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Long-lived stream: opt out of the platform's default invocation ceiling where supported
export const maxDuration = 300;

/**
 * Server-Sent Events stream of one workspace's activity (FR-13), for anyone
 * who can open the workspace (guests of a public workspace included).
 *
 * Access is checked when the stream opens and again on every heartbeat: a
 * member removed from a private workspace gets a `revoked` frame and the
 * stream closes within one interval.
 *
 * Every connection starts with a `catch-up` frame holding the latest events,
 * so what happened while the client had no stream is not lost.
 *
 * With `?board=1` the stream carries the workspace's board instead (FR-15):
 * see `subscribeBoardFeed`, which also re-checks access before every frame
 * and opens with the whole board, so it needs no `catch-up`.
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

    const wantsBoard = new URL(request.url).searchParams.get("board") === "1";

    return createSseResponse({
        signal: request.signal,
        ready: { workspaceId, at: new Date().toISOString() },
        subscribe: (channel) =>
            wantsBoard
                ? subscribeBoardFeed(channel, userId, workspaceId)
                : activityBus.subscribe(
                      workspaceId,
                      (payload: ActivityPayload) =>
                          channel.send("activity", payload),
                  ),
        catchUp: wantsBoard
            ? undefined
            : async (channel) => {
                  channel.send("catch-up", {
                      events: await getActivityEventsForUser(
                          userId,
                          workspaceId,
                      ),
                  });
              },
        onHeartbeat: (channel) => {
            void getWorkspaceRoleForUser(userId, workspaceId).then(
                (role) => {
                    if (role) return;
                    channel.send("revoked", { workspaceId });
                    channel.close();
                },
                () => {
                    // A failed check is not a revocation; the next heartbeat
                    // tries again.
                },
            );
        },
    });
}
