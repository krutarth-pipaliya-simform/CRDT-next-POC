import type { IncomingMessage, Server as HttpServer } from "http";
import type { Duplex } from "stream";
import { WebSocketServer, type WebSocket } from "ws";
// @ts-expect-error y-websocket/bin/utils has no separate type definitions
import { docs, setupWSConnection } from "y-websocket/bin/utils";

import { envConfig } from "../config/env.js";
import type { CollabRoomSummary, CollabStatsResponse } from "../types/index.js";
import {
    createAwarenessGuard,
    isReadOnlyMessage,
    verifyCollabTicket,
    type CollabGrant,
} from "./collab-auth.js";

let wssInstance: WebSocketServer | null = null;

/** The user behind each open connection, from its ticket. */
const connectionUsers = new WeakMap<WebSocket, string>();

/** The room a client asked for (`/<room>` or `?room=`) and its ticket. */
function readUpgradeRequest(
    req: IncomingMessage,
): { room: string; token: string | null } | null {
    try {
        const url = new URL(req.url || "/", "http://collab.local");
        const room =
            url.searchParams.get("room") ||
            decodeURIComponent(url.pathname.slice(1)) ||
            "default";
        return { room, token: url.searchParams.get("token") };
    } catch {
        return null;
    }
}

/**
 * Makes `conn` the owner of awareness client id `clientId` in `room`, so the
 * entry leaves with it (y-websocket records each connection's ids in
 * `doc.conns`). Refused if another user's connection owns the id. The same
 * user's id moves over: that is a client reconnecting before the server has
 * noticed that its old socket died.
 */
function claimClientId(
    room: string,
    conn: WebSocket,
    clientId: number,
): boolean {
    const conns = (
        docs as Map<string, { conns: Map<WebSocket, Set<number>> }>
    ).get(room)?.conns;
    const own = conns?.get(conn);
    if (!conns || !own) return false;

    for (const [other, ids] of conns) {
        if (other === conn || !ids.has(clientId)) continue;
        if (connectionUsers.get(other) !== connectionUsers.get(conn)) {
            return false;
        }
        ids.delete(clientId);
    }
    own.add(clientId);
    return true;
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
    // `end` flushes the response before closing; `destroy` could cut it off.
    socket.end(
        `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
}

/**
 * Drops every incoming message `accept` refuses before y-websocket sees it.
 * Must run before `setupWSConnection`, which registers the message listener.
 */
function filterIncoming(
    conn: WebSocket,
    accept: (message: Uint8Array) => boolean,
): void {
    const on = conn.on.bind(conn) as (
        event: string,
        listener: (...args: unknown[]) => void,
    ) => WebSocket;

    conn.on = ((event: string, listener: (...args: unknown[]) => void) => {
        if (event !== "message") return on(event, listener);
        return on(event, (data: unknown, ...rest: unknown[]) => {
            if (!accept(new Uint8Array(data as ArrayBuffer))) return;
            listener(data, ...rest);
        });
    }) as WebSocket["on"];
}

/**
 * Joins an accepted socket to its room.
 *
 * Read-only clients keep their reads (sync step 1) and awareness but lose
 * document changes (`isReadOnlyMessage`), and every connection may publish
 * only its own client's awareness (`createAwarenessGuard`).
 */
export function joinRoom(
    conn: WebSocket,
    req: IncomingMessage,
    room: string,
    grant: CollabGrant,
): void {
    connectionUsers.set(conn, grant.userId);
    const mayPublish = createAwarenessGuard(room, grant.userId, (clientId) =>
        claimClientId(room, conn, clientId),
    );

    filterIncoming(
        conn,
        (message) =>
            (!grant.readOnly || isReadOnlyMessage(message)) &&
            mayPublish(message),
    );
    setupWSConnection(conn, req, { docName: room, gc: true });
}

/**
 * Accepts a WebSocket only with a ticket the app signed for that room
 * (`verifyCollabTicket`); anything else is refused with 401 before the
 * upgrade, so no room state is ever sent to it.
 */
export function initWebSocketService(server: HttpServer): WebSocketServer {
    if (wssInstance) {
        return wssInstance;
    }

    const wss = new WebSocketServer({ noServer: true });

    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head) => {
        const request = readUpgradeRequest(req);
        if (!request) {
            rejectUpgrade(socket, 400, "Bad Request");
            return;
        }

        const grant = verifyCollabTicket(
            request.token,
            request.room,
            envConfig.collabSecret,
        );
        if (!grant) {
            rejectUpgrade(socket, 401, "Unauthorized");
            return;
        }

        wss.handleUpgrade(req, socket, head, (conn) => {
            wss.emit("connection", conn, req, request.room, grant);
        });
    });

    wss.on(
        "connection",
        (
            conn: WebSocket,
            req: IncomingMessage,
            room: string,
            grant: CollabGrant,
        ) => {
            try {
                joinRoom(conn, req, room, grant);
            } catch (err) {
                console.error("[Collab WS] Connection setup error:", err);
                conn.close(1011, "Internal server error during session setup");
            }
        },
    );

    wss.on("error", (err: Error) => {
        console.error(
            "[Collab WS] WebSocket server encountered an error:",
            err,
        );
    });

    wssInstance = wss;
    return wss;
}

export function getCollabMetrics(): CollabStatsResponse {
    const roomsList: CollabRoomSummary[] = [];
    let activeConnectionsCount = 0;

    if (wssInstance) {
        activeConnectionsCount = wssInstance.clients.size;
    }

    if (docs instanceof Map) {
        docs.forEach(
            (doc: { conns?: Map<WebSocket, Set<number>> }, name: string) => {
                const connsCount = doc.conns ? doc.conns.size : 0;
                roomsList.push({
                    roomName: name,
                    connectionsCount: connsCount,
                });
            },
        );
    }

    return {
        totalActiveRooms: roomsList.length,
        totalActiveConnections: activeConnectionsCount,
        rooms: roomsList,
        timestamp: new Date().toISOString(),
    };
}

export async function closeWebSocketService(): Promise<void> {
    if (!wssInstance) return;

    return new Promise((resolve) => {
        const server = wssInstance;
        wssInstance = null;

        if (!server) {
            resolve();
            return;
        }

        // With `noServer`, close() waits for open sockets it never closes
        // itself, so end them first or shutdown hangs.
        for (const client of server.clients) client.terminate();

        server.close(() => {
            console.log("[Collab WS] WebSocket server closed successfully.");
            resolve();
        });
    });
}
