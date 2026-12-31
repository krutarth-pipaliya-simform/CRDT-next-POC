import { z } from "zod";

/**
 * The kinds of `ActivityKind` in prisma/schema.prisma. Copied rather than
 * imported so the browser bundle never pulls in the Prisma client;
 * `activity.test.ts` fails if the two lists drift.
 */
export const ACTIVITY_KINDS = [
    "DOCUMENT_CREATED",
    "TASK_CREATED",
    "TASK_ASSIGNED",
    "TASK_COMPLETED",
    "MEMBER_JOINED",
] as const;

/** Validates an `activity` frame from the workspace activity stream. */
export const activityPayloadSchema = z.object({
    id: z.string().min(1),
    kind: z.enum(ACTIVITY_KINDS),
    workspaceId: z.string().min(1),
    subject: z.string().nullable(),
    detail: z.string().nullable(),
    href: z.string().nullable(),
    createdAt: z.string().min(1),
    actor: z
        .object({
            id: z.string().min(1),
            name: z.string().nullable(),
            image: z.string().nullable(),
        })
        .nullable(),
});

/** The `catch-up` frame that opens every stream: the latest events. */
export const activityCatchUpSchema = z.object({
    events: z.array(activityPayloadSchema),
});
