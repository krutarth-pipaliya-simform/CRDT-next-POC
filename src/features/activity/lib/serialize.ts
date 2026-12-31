import type { ActivityKind } from "@prisma/client";

import { dropDeleted } from "@/lib/reconcile-snapshot";

import { ACTIVITY_STREAM_LIMIT, type ActivityPayload } from "../types";

/** The columns every activity read selects, so rows serialize the same way. */
export const ACTIVITY_SELECT = {
    id: true,
    kind: true,
    workspaceId: true,
    subject: true,
    detail: true,
    href: true,
    createdAt: true,
    actor: { select: { id: true, name: true, image: true } },
} as const;

export interface ActivityRow {
    id: string;
    kind: ActivityKind;
    workspaceId: string;
    subject: string | null;
    detail: string | null;
    href: string | null;
    createdAt: Date;
    actor: { id: string; name: string | null; image: string | null } | null;
}

/**
 * Events recorded before assignees had a neutral label kept an unnamed
 * assignee's email address as `detail`. Visitors of a public workspace read
 * this feed, so it is dropped and the sentence says "a teammate".
 */
const EMAIL = /^[^\s@]+@\S+$/;

export function toActivityPayload(row: ActivityRow): ActivityPayload {
    return {
        ...row,
        detail: row.detail && EMAIL.test(row.detail) ? null : row.detail,
        createdAt: row.createdAt.toISOString(),
    };
}

/**
 * Newest first, one row per id, at most `limit`: merges what the server
 * rendered with what the stream delivered since.
 */
export function mergeActivity(
    current: ActivityPayload[],
    incoming: ActivityPayload[],
    limit: number,
): ActivityPayload[] {
    const byId = new Map<string, ActivityPayload>();
    for (const event of [...incoming, ...current]) {
        if (!byId.has(event.id)) byId.set(event.id, event);
    }
    return [...byId.values()]
        .sort(
            (a, b) =>
                b.createdAt.localeCompare(a.createdAt) ||
                b.id.localeCompare(a.id),
        )
        .slice(0, limit);
}

/**
 * Adopts the server's latest events as the truth for the window they cover:
 * held events in it that the server no longer has (their task or document was
 * deleted) are dropped. `settled` is up to when that read has surely seen
 * every event.
 */
export function reconcileActivity(
    current: ActivityPayload[],
    latest: ActivityPayload[],
    settled: number,
): ActivityPayload[] {
    const kept = dropDeleted(current, latest, {
        settled,
        complete: latest.length < ACTIVITY_STREAM_LIMIT,
    });
    return mergeActivity(kept, latest, ACTIVITY_STREAM_LIMIT);
}
