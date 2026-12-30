import type { IncomingMessage, Server as HttpServer } from "http";
import type { Duplex } from "stream";
import { WebSocketServer, type WebSocket } from "ws";
// @ts-expect-error y-websocket/bin/utils has no separate type definitions
import { docs, setupWSConnection } from "y-websocket/bin/utils";

import { envConfig } from "../config/env.js";
import { reportError } from "../config/sentry.js";
import type { CollabRoomSummary, CollabStatsResponse } from "../types/index.js";
import {
    createAwarenessGuard,
    isReadOnlyMessage,
    readTicketMessage,
    verifyCollabTicket,
    type CollabGrant,
} from "./collab-auth.js";

/** Close code for a ticket that ran out; the app has it in `collab-rooms.ts`. */
const CLOSE_TICKET_EXPIRED = 4401;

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

const roomTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Frees `room` if it is empty `roomIdleMs` from now; every socket that closes
 * starts the wait again. y-websocket itself frees rooms only when it stores
 * them. Whether anyone is in is checked when the wait ends, in the same tick
 * as the removal, and joining is synchronous too, so nobody can be left with
 * a removed document. Clients keep their copy, and whoever comes back first
 * fills the new room from it.
 */
function freeRoomWhenIdle(room: string): void {
    clearTimeout(roomTimers.get(room));
    const timer = setTimeout(() => {
        roomTimers.delete(room);
        const doc = (
            docs as Map<
                string,
                { conns: Map<WebSocket, unknown>; destroy: () => void }
            >
        ).get(room);
        if (!doc || doc.conns.size > 0) return;
        docs.delete(room);
        doc.destroy();
    }, envConfig.roomIdleMs);
    // Must not keep a stopping server alive.
    timer.unref();
    roomTimers.set(room, timer);
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
    // `end` flushes the response before closing; `destroy` could cut it off.
    // Destroyed after that, because a client that never closes its side would
    // otherwise keep the socket, and a stopping server, waiting.
    socket.once("finish", () => socket.destroy());
    socket.end(
        `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
}

/**
 * Hands y-websocket what `accept` makes of each incoming message; null drops
 * the message.
 * Must run before `setupWSConnection`, which registers the message listener.
 */
function filterIncoming(
    conn: WebSocket,
    accept: (message: Uint8Array) => Uint8Array | null,
): void {
    const on = conn.on.bind(conn) as (
        event: string,
        listener: (...args: unknown[]) => void,
    ) => WebSocket;

    conn.on = ((event: string, listener: (...args: unknown[]) => void) => {
        if (event !== "message") return on(event, listener);
        return on(event, (data: unknown, ...rest: unknown[]) => {
            const accepted = accept(new Uint8Array(data as ArrayBuffer));
            if (accepted) listener(accepted, ...rest);
        });
    }) as WebSocket["on"];
}

/**
 * Joins an accepted socket to its room for as long as its ticket is valid.
 *
 * When the ticket runs out the socket is closed, so someone who lost access,
 * and gets no new ticket, is out within one ticket lifetime. A client that
 * still has access sends a renewed ticket over the open socket, which also
 * applies a changed role without a reconnect.
 *
 * Read-only clients keep their reads (sync step 1) and awareness but lose
 * document changes (`isReadOnlyMessage`), and every connection may publish
 * only its own client's awareness, well-formed (`createAwarenessGuard`).
 */
export function joinRoom(
    conn: WebSocket,
    req: IncomingMessage,
    room: string,
    initialGrant: CollabGrant,
): void {
    let grant = initialGrant;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const closeAtExpiry = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            // The peer may not answer the close and go on sending.
            expired = true;
            conn.close(CLOSE_TICKET_EXPIRED, "Ticket expired");
        }, grant.expiresAt - Date.now());
    };

    const renew = (token: string) => {
        const next = verifyCollabTicket(token, room, envConfig.collabSecret);
        // An older ticket is refused, or it could bring back a role that a
        // newer one took away.
        if (
            next?.userId === grant.userId &&
            next.expiresAt >= grant.expiresAt
        ) {
            grant = next;
            closeAtExpiry();
        }
    };

    connectionUsers.set(conn, grant.userId);
    const checkAwareness = createAwarenessGuard(
        room,
        grant.userId,
        (clientId) => claimClientId(room, conn, clientId),
    );

    filterIncoming(conn, (message) => {
        if (expired) return null;

        const token = readTicketMessage(message);
        if (token !== null) {
            renew(token);
            return null;
        }
        if (
            grant.expiresAt <= Date.now() ||
            (grant.readOnly && !isReadOnlyMessage(message))
        ) {
            return null;
        }
        return checkAwareness(message, grant.readOnly);
    });
    conn.on("close", () => {
        clearTimeout(timer);
        freeRoomWhenIdle(room);
    });

    setupWSConnection(conn, req, { docName: room, gc: true });
    closeAtExpiry();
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
        // Node leaves this socket without an error listener, so a client that
        // resets the connection while it is refused would end the process.
        socket.on("error", () => socket.destroy());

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
            // A malformed frame. `ws` closes the socket itself, but without a
            // listener the error would end the process.
            conn.on("error", (err) => {
                console.warn("[Collab WS] Connection error:", err.message);
            });

            try {
                joinRoom(conn, req, room, grant);
            } catch (err) {
                reportError("[Collab WS] Connection setup error:", err);
                conn.close(1011, "Internal server error during session setup");
            }
        },
    );

    wss.on("error", (err: Error) => {
        reportError("[Collab WS] WebSocket server encountered an error:", err);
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
