"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { liveStream } from "@/lib/live-stream";
import { boardChangesFrameSchema, boardFrameSchema } from "@/schemas/task";

import { useBoardStoreApi } from "../stores/board-store-provider";

/**
 * Feeds other people's changes into the board store, over the page's live
 * stream. Every connection opens with the whole board, so a stream that was
 * down (offline, a restart, a hidden tab) misses nothing. A frame that cannot
 * be read throws, and the stream starts over.
 */
export function useBoardStream(workspaceId: string): void {
    const store = useBoardStoreApi();
    const router = useRouter();

    useEffect(() => {
        const { setLive, replaceTasks, applyTasks, removeTasks } =
            store.getState();

        const unsubscribe = liveStream.subscribe({
            feed: { kind: "board", workspaceId },
            on: {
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
                    router.refresh();
                },
            },
            onStatus: (status) => {
                // `live` alone is not enough: the board has yet to arrive.
                if (status !== "live") setLive(false);
            },
        });

        return () => {
            unsubscribe();
            setLive(false);
        };
    }, [router, store, workspaceId]);
}
