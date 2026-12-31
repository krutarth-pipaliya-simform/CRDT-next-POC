"use client";

import { useEffect, useRef } from "react";

import { useSafeRefresh } from "@/hooks/use-safe-refresh";
import { liveStream } from "@/lib/live-stream";
import { roleFrameSchema } from "@/schemas/live";
import { boardChangesFrameSchema, boardFrameSchema } from "@/schemas/task";

import { useBoardStoreApi } from "../stores/board-store-provider";

/**
 * Feeds other people's changes into the board store, over the page's live
 * stream. Every connection opens with the whole board, so a stream that was
 * down (offline, a restart, a hidden tab) misses nothing. A frame that cannot
 * be read throws, and the stream starts over.
 *
 * It also reports the reader's role. When that no longer matches `canEdit`,
 * what the page was rendered with, the page is refreshed.
 */
export function useBoardStream(workspaceId: string, canEdit: boolean): void {
    const store = useBoardStoreApi();
    const { run: refresh } = useSafeRefresh();
    const canEditRef = useRef(canEdit);

    useEffect(() => {
        canEditRef.current = canEdit;
    }, [canEdit]);

    useEffect(() => {
        const { setLive, expectBoard, replaceTasks, applyTasks, removeTasks } =
            store.getState();

        const unsubscribe = liveStream.subscribe({
            feed: { kind: "board", workspaceId },
            on: {
                role: (data) => {
                    const { role } = roleFrameSchema.parse(data);
                    if ((role !== "GUEST") !== canEditRef.current) refresh();
                },
                board: (data) => {
                    replaceTasks(boardFrameSchema.parse(data).tasks);
                    setLive(true);
                },
                tasks: (data) => {
                    const { tasks, removedIds } =
                        boardChangesFrameSchema.parse(data);
                    applyTasks(tasks);
                    removeTasks(removedIds);
                },
                revoked: () => {
                    setLive(false);
                    // The page checks access itself and explains.
                    refresh();
                },
            },
            onOpen: expectBoard,
            onStatus: (status) => {
                // `live` alone is not enough: the board has yet to arrive.
                if (status !== "live") setLive(false);
            },
        });

        return () => {
            unsubscribe();
            setLive(false);
        };
    }, [refresh, store, workspaceId]);
}
