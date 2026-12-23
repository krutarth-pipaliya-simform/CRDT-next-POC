import { KeyedBus } from "@/lib/keyed-bus";

import "server-only";

/** Says which task changed, never what is in it: readers load it themselves. */
export interface BoardChange {
    taskId: string;
}

/**
 * Per-workspace hub behind the board's live updates. Every task write
 * publishes here once it is committed; the workspace activity stream reads it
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
