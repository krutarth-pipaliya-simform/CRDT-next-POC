import type { ActivityKind } from "@prisma/client";

/**
 * One workspace event on the wire (SSE) and in the feed. Dates are ISO
 * strings so the payload survives JSON.
 */
export interface ActivityPayload {
    id: string;
    kind: ActivityKind;
    workspaceId: string;
    subject: string | null;
    detail: string | null;
    href: string | null;
    createdAt: string;
    actor: {
        id: string;
        name: string | null;
        image: string | null;
    } | null;
}

/** Events shown on the workspace activity page. */
export const ACTIVITY_STREAM_LIMIT = 50;

export const ACTIVITY_KIND_ICONS: Record<ActivityKind, string> = {
    DOCUMENT_CREATED: "▤",
    TASK_CREATED: "◇",
    TASK_ASSIGNED: "◆",
    TASK_COMPLETED: "✓",
    MEMBER_JOINED: "＋",
};
