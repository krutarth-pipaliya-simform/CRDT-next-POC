"use client";

import { startTransition, useEffect, useId, useMemo, useRef } from "react";
import {
    DndContext,
    DragOverlay,
    MeasuringStrategy,
    MouseSensor,
    TouchSensor,
    useSensor,
    useSensors,
    type Announcements,
    type DragEndEvent,
    type DragOverEvent,
    type DragStartEvent,
    type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { Plus, Search, X } from "lucide-react";
import { toast } from "sonner";

import { PAGE_CONTAINER } from "@/components/layout/layout-styles";
import { PageHeader } from "@/components/layout/page-header";
import { NotchedCard } from "@/components/paddock/notched-card";
import { PaddockButton } from "@/components/paddock/paddock-button";
import { paddockFieldClasses } from "@/components/paddock/paddock-styles";
import { Tag } from "@/components/paddock/tag";
import { usePageUser } from "@/features/collab/hooks/use-page-user";
import { useOutboxTasks } from "@/features/pwa/hooks/use-outbox-tasks";
import { settleAction } from "@/features/pwa/lib/action-failure";
import { cn } from "@/lib/cn";

import { moveTaskAction } from "../actions/move-task";
import { useBoardStream } from "../hooks/use-board-stream";
import {
    boardKeyboardCoordinates,
    columnItemsFrom,
    columnOverlapCollision,
    dropNeighbours,
    dropPosition,
    findColumn,
} from "../lib/board-dnd";
import { BoardKeyboardSensor } from "../lib/board-keyboard-sensor";
import { filterTasks } from "../stores/board-store";
import {
    BoardStoreProvider,
    useBoardStore,
    useBoardStoreApi,
} from "../stores/board-store-provider";
import type { TaskWithAssignee } from "../types";
import {
    COLUMN_ORDER,
    isTaskGone,
    TASK_GONE,
    TASK_STATUS_LABELS,
} from "../types";
import type { MemberOption } from "./assignee-picker";
import { CreateTaskDialog } from "./create-task-dialog";
import { KanbanColumn } from "./kanban-column";
import { TaskCard } from "./task-card";
import { TaskDetailDialog } from "./task-detail-dialog";

export interface KanbanBoardProps {
    initialTasks: TaskWithAssignee[];
    workspaceId: string;
    /** Who is logged in; the board stays with who that was when it opened. */
    currentUserId: string;
    members: MemberOption[];
    canEdit?: boolean;
    /** Small label above the hero title, e.g. "Halden Studio — Tasks". */
    eyebrow?: string;
}

const SCREEN_READER_INSTRUCTIONS = {
    draggable:
        "Press Space to pick up the task. Use the arrow keys to move it, then press Space or Enter to drop it, or Escape to cancel. Press Enter to open the task.",
};

const READ_ONLY_INSTRUCTIONS = { draggable: "Press Enter to open the task." };

export function KanbanBoard(props: KanbanBoardProps) {
    return (
        <BoardStoreProvider
            key={props.workspaceId}
            initialTasks={props.initialTasks}
        >
            <BoardView {...props} />
        </BoardStoreProvider>
    );
}

interface BoardToolbarProps {
    canEdit: boolean;
}

/** The search box and "New task" button; re-renders on the query alone. */
function BoardToolbar({ canEdit }: BoardToolbarProps) {
    const searchQuery = useBoardStore((s) => s.searchQuery);
    const setSearchQuery = useBoardStore((s) => s.setSearchQuery);
    const openCreate = useBoardStore((s) => s.openCreate);

    return (
        <>
            <div className="relative w-[17.5rem] max-w-full">
                <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-paddock-subtle"
                    strokeWidth={2}
                />
                <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search tasks"
                    aria-label="Filter tasks"
                    className={cn(
                        paddockFieldClasses,
                        "h-13 pr-12 pl-10.5 [&::-webkit-search-cancel-button]:appearance-none",
                    )}
                />
                {searchQuery && (
                    <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        aria-label="Clear search query"
                        className="absolute top-1/2 right-1 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-paddock text-paddock-ink transition-colors hover:bg-paddock-ink/8"
                    >
                        <X
                            aria-hidden="true"
                            className="size-4"
                            strokeWidth={2.4}
                        />
                    </button>
                )}
            </div>

            {canEdit && (
                <PaddockButton
                    variant="primary"
                    onClick={() => openCreate("TODO")}
                    className="h-13 px-5.5"
                >
                    <Plus
                        aria-hidden="true"
                        className="size-5"
                        strokeWidth={2.6}
                    />
                    New task
                </PaddockButton>
            )}
        </>
    );
}

interface BoardDialogsProps {
    workspaceId: string;
    currentUserId: string;
    members: MemberOption[];
    canEdit: boolean;
}

/** The create and detail dialogs, driven by the store rather than by props. */
function BoardDialogs({
    workspaceId,
    currentUserId,
    members,
    canEdit,
}: BoardDialogsProps) {
    const isCreateOpen = useBoardStore((s) => s.isCreateOpen);
    const createDefaultStatus = useBoardStore((s) => s.createDefaultStatus);
    const selectedTask = useBoardStore((s) => s.selectedTask);
    const isSelectedGone = useBoardStore(
        (s) =>
            s.selectedTask !== null &&
            !s.tasks.some((task) => task.id === s.selectedTask?.id),
    );
    const applyTasks = useBoardStore((s) => s.applyTasks);
    const removeTasks = useBoardStore((s) => s.removeTasks);
    const closeCreate = useBoardStore((s) => s.closeCreate);
    const closeTask = useBoardStore((s) => s.closeTask);

    // Keyed on the column so "+" on a column opens the form already set to
    // that column.
    return (
        <>
            <CreateTaskDialog
                key={createDefaultStatus}
                workspaceId={workspaceId}
                currentUserId={currentUserId}
                members={members}
                open={isCreateOpen}
                onOpenChange={(open) => {
                    if (!open) closeCreate();
                }}
                defaultStatus={createDefaultStatus}
                onTaskCreated={(task) => applyTasks([task])}
            />

            <TaskDetailDialog
                task={selectedTask}
                currentUserId={currentUserId}
                members={members}
                open={selectedTask !== null}
                onOpenChange={(open) => {
                    if (!open) closeTask();
                }}
                canEdit={canEdit}
                isDeleted={isSelectedGone}
                onTaskUpdated={(task) => applyTasks([task])}
                onTaskDeleted={(taskId) => removeTasks([taskId])}
            />
        </>
    );
}

function BoardView({
    workspaceId,
    currentUserId: loggedInUserId,
    members,
    canEdit = false,
    eyebrow,
}: KanbanBoardProps) {
    const { id: currentUserId } = usePageUser({ id: loggedInUserId });
    const store = useBoardStoreApi();
    const tasks = useBoardStore((s) => s.tasks);
    const searchQuery = useBoardStore((s) => s.searchQuery);
    const activeTask = useBoardStore((s) => s.activeTask);
    const dragItems = useBoardStore((s) => s.dragItems);
    const overColumn = useBoardStore((s) => s.overColumn);
    const openTask = useBoardStore((s) => s.openTask);
    const openCreate = useBoardStore((s) => s.openCreate);
    const applyTasks = useBoardStore((s) => s.applyTasks);
    const removeTasks = useBoardStore((s) => s.removeTasks);
    useBoardStream(workspaceId, canEdit);

    // Said when the controls come or go, so that is not a mystery.
    const couldEditRef = useRef(canEdit);
    useEffect(() => {
        if (couldEditRef.current === canEdit) return;
        couldEditRef.current = canEdit;
        toast(
            canEdit
                ? "Your role changed. You can now edit this board."
                : "Your role changed. You can read this board but no longer edit it.",
        );
    }, [canEdit]);

    // dnd-kit numbers its describedby ids with a module counter, which differs
    // between the server render and hydration unless given a stable id.
    const dndContextId = useId();

    const sensors = useSensors(
        useSensor(MouseSensor, {
            activationConstraint: {
                distance: 6,
            },
        }),
        // A swipe scrolls; holding still for a moment picks the card up.
        useSensor(TouchSensor, {
            activationConstraint: {
                delay: 250,
                tolerance: 8,
            },
        }),
        useSensor(BoardKeyboardSensor, {
            coordinateGetter: boardKeyboardCoordinates,
            // Enter opens the task, so only Space picks a card up.
            keyboardCodes: {
                start: ["Space"],
                cancel: ["Escape"],
                end: ["Space", "Enter", "Tab"],
            },
        }),
    );

    const outboxEntries = useOutboxTasks(currentUserId, workspaceId);
    // An entry whose task has already arrived is about to leave the outbox.
    const unsentTasks = useMemo(() => {
        const arrived = new Set(tasks.map((task) => task.clientKey));
        return outboxEntries.filter((entry) => !arrived.has(entry.key));
    }, [outboxEntries, tasks]);

    const filteredTasks = useMemo(
        () => filterTasks(tasks, searchQuery),
        [tasks, searchQuery],
    );

    function handleDragStart(event: DragStartEvent) {
        if (!canEdit) return;
        const { tasks: current, startDrag } = store.getState();
        const task = current.find((t) => t.id === event.active.id);
        if (!task) return;
        startDrag(task, columnItemsFrom(filteredTasks));
    }

    // Moving into another column happens here, mid-drag, so the target
    // column opens a gap for the card. Reordering within a column is left to
    // the sortable strategy.
    function handleDragOver({ active, over }: DragOverEvent) {
        const state = store.getState();
        if (!state.dragItems) return;
        state.setOverColumn(over ? findColumn(state.dragItems, over.id) : null);
        if (!over) return;

        const dragged = active.rect.current.translated;
        const isBelow =
            dragged !== null &&
            dragged.top + dragged.height / 2 >
                over.rect.top + over.rect.height / 2;
        state.previewDragOver(String(active.id), String(over.id), isBelow);
    }

    function handleDragEnd({ active, over }: DragEndEvent) {
        const state = store.getState();
        const { resetDrag } = state;
        const items = state.dragItems;
        const startItems = state.dragStartItems;
        const activeId = String(active.id);
        const task = state.tasks.find((t) => t.id === activeId);

        if (items && !task) {
            // Someone deleted the card while it was being dragged.
            resetDrag();
            toast.error(TASK_GONE.error);
            return;
        }
        if (!over || !canEdit || !items || !startItems || !task) {
            resetDrag();
            return;
        }

        const column = findColumn(items, activeId);
        if (!column) {
            resetDrag();
            return;
        }

        // The same arithmetic the sortable strategy previews with, so the
        // card lands exactly where its ghost was shown.
        let ids = items[column];
        const overId = String(over.id);
        if (overId !== activeId && ids.includes(overId)) {
            ids = arrayMove(ids, ids.indexOf(activeId), ids.indexOf(overId));
        }

        const startColumn = findColumn(startItems, activeId);
        const unchanged =
            column === startColumn &&
            ids.length === startItems[column].length &&
            ids.every((id, i) => id === startItems[column][i]);
        if (unchanged) {
            resetDrag();
            return;
        }

        const position = dropPosition(state.tasks, column, ids, activeId);
        const placement = state.placeTask(activeId, column, position);
        resetDrag();

        startTransition(async () => {
            const result = await settleAction(
                moveTaskAction({
                    taskId: activeId,
                    userId: currentUserId,
                    status: column,
                    position,
                    ...dropNeighbours(state.tasks, column, ids, activeId),
                }),
                {
                    name: "[task] move",
                    outcome: "the task was not moved",
                    check: "Reload the page to see where it is.",
                },
            );
            // First the cards that made room, so the card never shows among
            // their old positions.
            if (result.success && result.shifted) applyTasks(result.shifted);
            // On a failure the card goes back to where the server has it,
            // rather than leave the board lying.
            if (placement) {
                store
                    .getState()
                    .settlePlacement(
                        activeId,
                        placement,
                        result.success ? result.data : undefined,
                    );
            }
            if (!result.success) {
                if (isTaskGone(result)) removeTasks([activeId]);
                toast.error(result.error);
            }
        });
    }

    const columns = dragItems ?? columnItemsFrom(filteredTasks);
    const taskById = new Map(tasks.map((t) => [t.id, t]));

    const titleOf = (id: UniqueIdentifier) =>
        taskById.get(String(id))?.title ?? "The task";
    const placeOf = (id: UniqueIdentifier) => {
        const column = findColumn(columns, id);
        const label = column ? TASK_STATUS_LABELS[column] : "the board";
        return taskById.has(String(id)) ? `${titleOf(id)} in ${label}` : label;
    };

    // Spoken by dnd-kit's live region: task titles and column names, never
    // raw ids.
    const announcements: Announcements = {
        onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
        onDragOver: ({ active, over }) =>
            over
                ? `${titleOf(active.id)} is over ${placeOf(over.id)}.`
                : `${titleOf(active.id)} is no longer over a column.`,
        onDragEnd: ({ active, over }) =>
            over
                ? `${titleOf(active.id)} was dropped in ${placeOf(over.id)}.`
                : `${titleOf(active.id)} was dropped outside the board and stays where it was.`,
        onDragCancel: ({ active }) =>
            `Moving ${titleOf(active.id)} was cancelled. It stays where it was.`,
    };

    return (
        <>
            <PageHeader
                eyebrow={eyebrow}
                serif="The"
                heavy="Board"
                description={
                    canEdit
                        ? "Drag a card to move it; on a touch screen, press and hold it first. Everyone on the board sees the move as it happens."
                        : "Open a card to read it. Moves show up here as members make them."
                }
                action={<BoardToolbar canEdit={canEdit} />}
            />

            <div className={cn(PAGE_CONTAINER, "flex flex-col gap-6")}>
                {/* Empty board: said once, above the columns, where it is seen */}
                {tasks.length === 0 && unsentTasks.length === 0 && (
                    <NotchedCard tone="sheet">
                        <div className="flex flex-wrap items-end justify-between gap-5">
                            <div className="max-w-[52ch]">
                                <Tag as="p" className="mb-2">
                                    Empty board
                                </Tag>
                                <p className="paddock-heavy m-0 text-[1.375rem] leading-none">
                                    No tasks on the board yet
                                </p>
                                <p className="m-0 mt-3 text-paddock-subtle">
                                    {canEdit
                                        ? "Create your first task to start organising deliverables, priorities and workflow stages."
                                        : "Tasks show up here when members create them."}
                                </p>
                            </div>
                            {canEdit ? (
                                <PaddockButton
                                    variant="outline"
                                    voice="plain"
                                    size="sm"
                                    onClick={() => openCreate("TODO")}
                                >
                                    Create the first task
                                </PaddockButton>
                            ) : null}
                        </div>
                    </NotchedCard>
                )}

                {/* Kanban columns. The board scrolls sideways inside its own
                    box on a narrow screen, never the page. */}
                <DndContext
                    id={dndContextId}
                    sensors={sensors}
                    collisionDetection={columnOverlapCollision}
                    measuring={{
                        droppable: { strategy: MeasuringStrategy.Always },
                    }}
                    accessibility={{
                        announcements,
                        screenReaderInstructions: canEdit
                            ? SCREEN_READER_INSTRUCTIONS
                            : READ_ONLY_INSTRUCTIONS,
                    }}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDragEnd={handleDragEnd}
                    onDragCancel={() => store.getState().resetDrag()}
                >
                    <div className="-mx-4 overflow-x-auto overscroll-x-contain px-4 pb-2 sm:mx-0 sm:px-0">
                        <div className="grid grid-cols-[repeat(5,minmax(14rem,1fr))] items-start gap-3">
                            {COLUMN_ORDER.map((status) => {
                                const colTasks = columns[status].flatMap(
                                    (id) => {
                                        const task = taskById.get(id);
                                        return task ? [task] : [];
                                    },
                                );

                                return (
                                    <KanbanColumn
                                        key={status}
                                        status={status}
                                        tasks={colTasks}
                                        currentUserId={currentUserId}
                                        unsentTasks={unsentTasks.filter(
                                            (entry) =>
                                                (entry.task.status ??
                                                    "TODO") === status,
                                        )}
                                        canEdit={canEdit}
                                        isFiltered={searchQuery.trim() !== ""}
                                        isDropTarget={
                                            activeTask !== null &&
                                            overColumn === status
                                        }
                                        onOpenDetail={openTask}
                                        onTaskUpdated={(task) =>
                                            applyTasks([task])
                                        }
                                        onTaskDeleted={(taskId) =>
                                            removeTasks([taskId])
                                        }
                                        onAddTask={
                                            canEdit ? openCreate : undefined
                                        }
                                    />
                                );
                            })}
                        </div>
                    </div>

                    {/* Drag Overlay Clone */}
                    <DragOverlay>
                        {activeTask ? (
                            <TaskCard
                                task={taskById.get(activeTask.id) ?? activeTask}
                                currentUserId={currentUserId}
                                canEdit={canEdit}
                                isOverlay
                            />
                        ) : null}
                    </DragOverlay>
                </DndContext>
            </div>

            <BoardDialogs
                workspaceId={workspaceId}
                currentUserId={currentUserId}
                members={members}
                canEdit={canEdit}
            />
        </>
    );
}
