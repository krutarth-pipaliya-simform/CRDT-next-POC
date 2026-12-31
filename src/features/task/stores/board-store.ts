import type { TaskStatus } from "@prisma/client";
import { devtools } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

import { findColumn, type ColumnItems } from "../lib/board-dnd";
import type { TaskWithAssignee } from "../types";

/** Where a card was dropped, shown until the server has answered. */
export interface TaskPlacement {
    status: TaskStatus;
    position: number;
}

export interface BoardState {
    /** What the board shows: `serverTasks` with `placements` on top. */
    tasks: TaskWithAssignee[];
    /** The newest version of each task the server has sent. */
    serverTasks: TaskWithAssignee[];
    /** Moves still being saved, by task id. */
    placements: Record<string, TaskPlacement>;
    /** Deleted tasks, so a list read before the delete cannot revive one. */
    removedIds: ReadonlySet<string>;
    /** Tasks that arrived since `expectBoard`: the board on its way may lack them. */
    arrivedIds: ReadonlySet<string>;
    /** The live stream is up, so it is the one that reports deletions. */
    isLive: boolean;
    searchQuery: string;
    /**
     * The task open in the detail dialog, if any, kept up to date. It stays
     * after someone deletes the task, so the dialog can say so.
     */
    selectedTask: TaskWithAssignee | null;
    isCreateOpen: boolean;
    createDefaultStatus: TaskStatus;
    /** The card being dragged. */
    activeTask: TaskWithAssignee | null;
    /** While a card is dragged the columns render from this. */
    dragItems: ColumnItems | null;
    /** The column the dragged card would land in. */
    overColumn: TaskStatus | null;
    /** Where every card sat when the drag began; a drag ending here writes nothing. */
    dragStartItems: ColumnItems | null;
}

export interface BoardActions {
    /**
     * Take in the list the page was rendered with. While the stream is live
     * it may be older than the board, so a task missing from it is kept.
     */
    syncTasks: (tasks: TaskWithAssignee[]) => void;
    /** The whole board is about to be read; `replaceTasks` follows. */
    expectBoard: () => void;
    /**
     * Take in the whole board: what is missing from it is gone, unless it
     * arrived after `expectBoard` (a task created while the board was read).
     */
    replaceTasks: (tasks: TaskWithAssignee[]) => void;
    /** Add or update tasks. An older version than the board's is ignored. */
    applyTasks: (tasks: TaskWithAssignee[]) => void;
    /** Tasks that were deleted, here or by someone else. */
    removeTasks: (taskIds: string[]) => void;
    setLive: (isLive: boolean) => void;
    /** Show a card where it was dropped, until `settlePlacement`. */
    placeTask: (
        taskId: string,
        status: TaskStatus,
        position: number,
    ) => TaskPlacement | null;
    /**
     * The move was saved (`saved`) or failed: show what the server has. A
     * newer move of the same card stays.
     */
    settlePlacement: (
        taskId: string,
        placement: TaskPlacement,
        saved?: TaskWithAssignee,
    ) => void;
    setSearchQuery: (query: string) => void;
    openTask: (task: TaskWithAssignee) => void;
    closeTask: () => void;
    openCreate: (status: TaskStatus) => void;
    closeCreate: () => void;
    startDrag: (task: TaskWithAssignee, items: ColumnItems) => void;
    /**
     * Move the ghost into the column under the pointer. `isBelow` says the
     * dragged card's centre is below the centre of the card it is over.
     */
    previewDragOver: (
        activeId: string,
        overId: string,
        isBelow: boolean,
    ) => void;
    setOverColumn: (column: TaskStatus | null) => void;
    resetDrag: () => void;
}

export type BoardStore = BoardState & BoardActions;

const IDLE_DRAG = {
    activeTask: null,
    dragItems: null,
    overColumn: null,
    dragStartItems: null,
} satisfies Partial<BoardState>;

/** `tasks` as shown, and the open task as it is now. */
function view(
    state: BoardState,
    changes: Partial<Pick<BoardState, "serverTasks" | "placements">>,
): Partial<BoardState> {
    const { serverTasks, placements } = { ...state, ...changes };
    const isMoving = Object.keys(placements).length > 0;
    const tasks = isMoving
        ? serverTasks.map((task) => ({ ...task, ...placements[task.id] }))
        : serverTasks;
    const { selectedTask } = state;
    return {
        ...changes,
        tasks,
        selectedTask:
            tasks.find((task) => task.id === selectedTask?.id) ?? selectedTask,
    };
}

/** `incoming`, except where the board already has a newer version. */
function newest(
    state: BoardState,
    incoming: TaskWithAssignee[],
): TaskWithAssignee[] {
    const held = new Map(state.serverTasks.map((task) => [task.id, task]));
    return incoming
        .filter((task) => !state.removedIds.has(task.id))
        .map((task) => {
            const current = held.get(task.id);
            return current && current.updatedAt > task.updatedAt
                ? current
                : task;
        });
}

function merge(
    state: BoardState,
    incoming: TaskWithAssignee[],
): TaskWithAssignee[] {
    const fresh = new Map(
        newest(state, incoming).map((task) => [task.id, task]),
    );
    const merged = state.serverTasks.map((task) => {
        const update = fresh.get(task.id);
        fresh.delete(task.id);
        return update ?? task;
    });
    return [...merged, ...fresh.values()];
}

/** `arrivedIds` with the tasks of `incoming` that are new to the board. */
function arrivals(
    state: BoardState,
    incoming: TaskWithAssignee[],
): ReadonlySet<string> {
    const held = new Set(state.serverTasks.map((task) => task.id));
    const added = incoming.filter((task) => !held.has(task.id));
    return new Set([...state.arrivedIds, ...added.map((task) => task.id)]);
}

/** Tasks matching the search box by title, description or assignee name. */
export function filterTasks(
    tasks: TaskWithAssignee[],
    query: string,
): TaskWithAssignee[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return tasks;
    return tasks.filter(
        (t) =>
            t.title.toLowerCase().includes(needle) ||
            t.description?.toLowerCase().includes(needle) ||
            t.assignee?.user.name?.toLowerCase().includes(needle),
    );
}

/**
 * One board store per mounted board, created from the server-rendered tasks
 * (see `BoardStoreProvider`). Never a module singleton: on the server that
 * would share one board between requests.
 */
export function createBoardStore(initialTasks: TaskWithAssignee[]) {
    return createStore<BoardStore>()(
        devtools(
            (set, get) => ({
                tasks: initialTasks,
                serverTasks: initialTasks,
                placements: {},
                removedIds: new Set(),
                arrivedIds: new Set(),
                isLive: false,
                searchQuery: "",
                selectedTask: null,
                isCreateOpen: false,
                createDefaultStatus: "TODO",
                ...IDLE_DRAG,

                syncTasks: (tasks) =>
                    set(
                        (s) => ({
                            // While no stream is open, tasks sent from the
                            // offline outbox arrive only with a page list.
                            arrivedIds: arrivals(s, tasks),
                            ...view(s, {
                                serverTasks: s.isLive
                                    ? merge(s, tasks)
                                    : newest(s, tasks),
                            }),
                        }),
                        undefined,
                        "syncTasks",
                    ),
                expectBoard: () =>
                    set({ arrivedIds: new Set() }, undefined, "expectBoard"),
                replaceTasks: (tasks) =>
                    set(
                        (s) => {
                            const read = new Set(tasks.map((task) => task.id));
                            const arrived = s.serverTasks.filter(
                                (task) =>
                                    s.arrivedIds.has(task.id) &&
                                    !read.has(task.id),
                            );
                            return view(s, {
                                serverTasks: [...newest(s, tasks), ...arrived],
                            });
                        },
                        undefined,
                        "replaceTasks",
                    ),
                applyTasks: (tasks) =>
                    set(
                        (s) => ({
                            arrivedIds: arrivals(s, tasks),
                            ...view(s, { serverTasks: merge(s, tasks) }),
                        }),
                        undefined,
                        "applyTasks",
                    ),
                removeTasks: (taskIds) => {
                    if (taskIds.length === 0) return;
                    set(
                        (s) => {
                            const removedIds = new Set([
                                ...s.removedIds,
                                ...taskIds,
                            ]);
                            return {
                                removedIds,
                                ...view(s, {
                                    serverTasks: s.serverTasks.filter(
                                        (task) => !removedIds.has(task.id),
                                    ),
                                }),
                            };
                        },
                        undefined,
                        "removeTasks",
                    );
                },
                setLive: (isLive) => set({ isLive }, undefined, "setLive"),
                placeTask: (taskId, status, position) => {
                    if (!get().tasks.some((t) => t.id === taskId)) return null;
                    const placement = { status, position };
                    set(
                        (s) =>
                            view(s, {
                                placements: {
                                    ...s.placements,
                                    [taskId]: placement,
                                },
                            }),
                        undefined,
                        "placeTask",
                    );
                    return placement;
                },
                settlePlacement: (taskId, placement, saved) =>
                    set(
                        (s) => {
                            const { [taskId]: latest, ...others } =
                                s.placements;
                            return view(s, {
                                placements:
                                    latest === placement
                                        ? others
                                        : s.placements,
                                serverTasks: saved
                                    ? merge(s, [saved])
                                    : s.serverTasks,
                            });
                        },
                        undefined,
                        "settlePlacement",
                    ),

                setSearchQuery: (searchQuery) =>
                    set({ searchQuery }, undefined, "setSearchQuery"),
                openTask: (selectedTask) =>
                    set({ selectedTask }, undefined, "openTask"),
                closeTask: () =>
                    set({ selectedTask: null }, undefined, "closeTask"),
                openCreate: (createDefaultStatus) =>
                    set(
                        { createDefaultStatus, isCreateOpen: true },
                        undefined,
                        "openCreate",
                    ),
                closeCreate: () =>
                    set({ isCreateOpen: false }, undefined, "closeCreate"),

                startDrag: (task, items) =>
                    set(
                        {
                            activeTask: task,
                            dragItems: items,
                            dragStartItems: items,
                            overColumn: task.status,
                        },
                        undefined,
                        "startDrag",
                    ),
                previewDragOver: (activeId, overId, isBelow) =>
                    set(
                        (s) => {
                            const items = s.dragItems;
                            if (!items) return s;
                            const from = findColumn(items, activeId);
                            const to = findColumn(items, overId);
                            if (!from || !to || from === to) return s;

                            const target = items[to];
                            const overIndex = target.indexOf(overId);
                            const index =
                                overIndex === -1
                                    ? target.length
                                    : overIndex + (isBelow ? 1 : 0);

                            return {
                                dragItems: {
                                    ...items,
                                    [from]: items[from].filter(
                                        (id) => id !== activeId,
                                    ),
                                    [to]: [
                                        ...target.slice(0, index),
                                        activeId,
                                        ...target.slice(index),
                                    ],
                                },
                            };
                        },
                        undefined,
                        "previewDragOver",
                    ),
                setOverColumn: (overColumn) =>
                    set({ overColumn }, undefined, "setOverColumn"),
                resetDrag: () => set(IDLE_DRAG, undefined, "resetDrag"),
            }),
            {
                name: "board-store",
                enabled: process.env.NODE_ENV === "development",
            },
        ),
    );
}

export type BoardStoreApi = ReturnType<typeof createBoardStore>;
