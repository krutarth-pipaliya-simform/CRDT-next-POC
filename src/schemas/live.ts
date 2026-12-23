import { z } from "zod";

import { workspaceRoleSchema } from "@/schemas/workspace";

const workspaceIdParam = z.string().min(1).max(64).optional();

/** The query of `/api/live`: what the stream carries beside the inbox. */
export const liveQuerySchema = z.object({
    board: workspaceIdParam,
    activity: workspaceIdParam,
});

/** The `ready` frame, always first: whose stream this is. */
export const readyFrameSchema = z.object({ userId: z.string().min(1) });

/** The `revoked` frame: the reader can no longer open this workspace. */
export const revokedFrameSchema = z.object({
    workspaceId: z.string().min(1),
});

/** The `role` frame: what the reader is in the board's workspace. */
export const roleFrameSchema = z.object({ role: workspaceRoleSchema });
