export type SaveState =
    "idle" | "pending" | "saving" | "saved" | "failed" | "offline" | "readonly";

export type ConnectionStatus =
    "connecting" | "connected" | "disconnected" | "synced";

/**
 * Why the editor is read-only: another tab of yours, a guest's role, or
 * (found out while it was open) the document, your edit access or all your
 * access is gone, or someone else logged in on this browser.
 */
export type ReadOnlyReason =
    | "another_session"
    | "taken_over"
    | "guest"
    | "deleted"
    | "no_edit_access"
    | "no_access"
    | "other_user"
    | null;

export interface SaveFailure {
    /**
     * "deleted", "forbidden" and "other_user" (the page was opened by someone
     * else than is logged in now) end editing. "rejected" means the same state
     * would be refused again. The others are worth retrying.
     */
    code:
        | "deleted"
        | "forbidden"
        | "other_user"
        | "signed_out"
        | "rejected"
        | "failed";
    /** Shown to the user. */
    error: string;
}

export interface SessionAwarenessData {
    sessionId: string;
    joinedAt: number;
    takeoverTimestamp?: number;
}

export interface PresenceUser {
    id: string;
    name: string;
    color: string;
    avatarUrl?: string | null;
    lastActive?: number;
}

export interface DocumentItem {
    id: string;
    title: string;
    workspaceId: string;
    createdAt: Date;
    updatedAt: Date;
}

export interface DocumentDetail extends DocumentItem {
    contentBase64?: string | null;
}
