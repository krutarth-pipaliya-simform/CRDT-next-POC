/**
 * Room names on the collaboration server. The app signs tickets for these
 * names and the browser joins them, so both sides build them here.
 */
export const collabRooms = {
    document: (workspaceId: string, documentId: string) =>
        `${workspaceId}:${documentId}`,
    chat: (workspaceId: string) => `chat:${workspaceId}`,
    /** Awareness only: who is online in the workspace, and their status. */
    presence: (workspaceId: string) => `presence:${workspaceId}`,
};

/**
 * Permission to join one room on the collaboration server, signed by the app.
 * The browser sends `token` as the `token` query parameter of the WebSocket
 * URL, and again over the open socket when it renews.
 */
export interface CollabTicket {
    token: string;
    /** Whom it was signed for: whoever was logged in at that moment. */
    userId: string;
    /**
     * How long the ticket lasts from now. A duration, not a time of day: the
     * browser's clock may be wrong.
     */
    lifetimeMs: number;
    /** The collaboration server drops this holder's changes. */
    readOnly: boolean;
}

/** Close code of a socket whose ticket ran out (`server/src/services/ws-service.ts`). */
export const COLLAB_CLOSE_TICKET_EXPIRED = 4401;
