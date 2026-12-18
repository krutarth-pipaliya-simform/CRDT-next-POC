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
 * URL; `expiresAt` (epoch ms) tells it when to ask for a new one.
 */
export interface CollabTicket {
    token: string;
    expiresAt: number;
}
