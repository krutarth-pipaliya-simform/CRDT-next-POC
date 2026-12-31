import { z } from "zod";

const id = z.string().min(1).max(64);

/** Which collaboration room a ticket is asked for. */
export const collabTargetSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("document"), workspaceId: id, documentId: id }),
    z.object({ kind: z.literal("chat"), workspaceId: id }),
    z.object({ kind: z.literal("presence"), workspaceId: id }),
]);

export type CollabTarget = z.infer<typeof collabTargetSchema>;
