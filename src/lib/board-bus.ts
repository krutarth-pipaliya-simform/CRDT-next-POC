import { KeyedBus } from "@/lib/keyed-bus";

import "server-only";

/**
 * Says which task changed, and which cards moved down to make room for it, or
 * whose role in the workspace did (a user id); never the new state: readers
 * load it themselves.
 */
export type BoardChange =
    { taskId: string; shiftedIds?: string[] } | { roleOf: string };

/**
 * Per-workspace hub behind the board's live updates. Every task write
 * and role change publishes here once it is committed; the live stream reads it
 * (see `subscribeBoardFeed`).
 */
class BoardBus extends KeyedBus<BoardChange> {
    constructor() {
        super("BoardBus");
    }
}

// One hub per process, for the same reasons as `activityBus`.
export const boardBus: BoardBus = globalThis.boardBus ?? new BoardBus();
globalThis.boardBus = boardBus;

export type { BoardBus };
