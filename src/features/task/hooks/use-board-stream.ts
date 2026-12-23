"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { boardChangesFrameSchema, boardFrameSchema } from "@/schemas/task";

import { useBoardStoreApi } from "../stores/board-store-provider";

const RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_DELAY_MS = 60_000;
/** How long a hidden board keeps its stream. */
export const HIDDEN_GRACE_MS = 5_000;

/**
 * Feeds other people's changes into the board store, over the workspace
 * activity stream. Every connection opens with the whole board, so a stream
 * that was down (offline, a restart, a hidden tab) misses nothing.
 *
 * A hidden tab lets go of its stream: over HTTP/1.1 a browser allows six
 * connections per site, and a few boards left open would use them all up.
 */
export function useBoardStream(workspaceId: string): void {
    const store = useBoardStoreApi();
    const router = useRouter();

    useEffect(() => {
        if (typeof EventSource === "undefined") return;

        const { setLive, replaceTasks, applyTasks, removeTasks } =
            store.getState();
        let source: EventSource | null = null;
        let isRevoked = false;
        let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
        let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
        let reconnectDelay = RECONNECT_DELAY_MS;

        const disconnect = () => {
            clearTimeout(reconnectTimer);
            source?.close();
            source = null;
            setLive(false);
        };

        const retryLater = () => {
            disconnect();
            reconnectTimer = setTimeout(connect, reconnectDelay);
            reconnectDelay = Math.min(
                reconnectDelay * 2,
                MAX_RECONNECT_DELAY_MS,
            );
        };

        /** A frame that cannot be used means the board can no longer be trusted. */
        const onFrame =
            (apply: (data: unknown) => void) =>
            (event: MessageEvent<string>) => {
                try {
                    apply(JSON.parse(event.data));
                } catch (error) {
                    console.error("[Board] Unusable live update:", error);
                    retryLater();
                }
            };

        function connect() {
            if (source || isRevoked) return;
            clearTimeout(reconnectTimer);

            source = new EventSource(
                `/api/workspaces/${encodeURIComponent(workspaceId)}/activity/stream?board=1`,
            );
            source.addEventListener(
                "board",
                onFrame((data) => {
                    replaceTasks(boardFrameSchema.parse(data).tasks);
                    setLive(true);
                    reconnectDelay = RECONNECT_DELAY_MS;
                }),
            );
            source.addEventListener(
                "tasks",
                onFrame((data) => {
                    const { tasks, removedIds } =
                        boardChangesFrameSchema.parse(data);
                    applyTasks(tasks);
                    removeTasks(removedIds);
                }),
            );
            // The server may end a stream so that access is checked again.
            source.addEventListener("renew", () => {
                disconnect();
                connect();
            });
            source.addEventListener("revoked", () => {
                isRevoked = true;
                disconnect();
                // The page checks access itself and explains.
                router.refresh();
            });
            source.onerror = retryLater;
        }

        const reconnectNow = () => {
            if (document.hidden) return;
            reconnectDelay = RECONNECT_DELAY_MS;
            connect();
        };
        const handleVisibility = () => {
            clearTimeout(hiddenTimer);
            if (document.hidden) {
                hiddenTimer = setTimeout(disconnect, HIDDEN_GRACE_MS);
            } else {
                reconnectNow();
            }
        };

        connect();
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("online", reconnectNow);

        return () => {
            clearTimeout(hiddenTimer);
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("online", reconnectNow);
            disconnect();
        };
    }, [router, store, workspaceId]);
}
