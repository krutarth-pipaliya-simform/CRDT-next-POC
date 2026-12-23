import {
    closestCenter,
    KeyboardCode,
    type ClientRect,
    type CollisionDetection,
    type KeyboardCoordinateGetter,
    type UniqueIdentifier,
} from "@dnd-kit/core";
import {
    hasSortableData,
    sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import type { TaskStatus } from "@prisma/client";

import { taskStatusSchema } from "@/schemas/task";

import { COLUMN_ORDER } from "../types";
import { positionBetween } from "./position";

/** Task ids per column, top to bottom. */
export type ColumnItems = Record<TaskStatus, string[]>;

interface PlacedTask {
    id: string;
    status: TaskStatus;
    position: number;
}

/** Top to bottom. A tie goes by id, so every open board shows one order. */
function byPosition(a: PlacedTask, b: PlacedTask): number {
    return a.position - b.position || (a.id < b.id ? -1 : 1);
}

export function columnItemsFrom(tasks: ReadonlyArray<PlacedTask>): ColumnItems {
    const items: ColumnItems = {
        BACKLOG: [],
        TODO: [],
        IN_PROGRESS: [],
        REVIEW: [],
        DONE: [],
    };
    for (const task of [...tasks].sort(byPosition)) {
        items[task.status].push(task.id);
    }
    return items;
}

/** The column an id belongs to: a column's own id is its status. */
export function findColumn(
    items: ColumnItems,
    id: UniqueIdentifier,
): TaskStatus | null {
    const status = taskStatusSchema.safeParse(id);
    if (status.success) return status.data;
    return (
        COLUMN_ORDER.find((column) => items[column].includes(String(id))) ??
        null
    );
}

/**
 * The position for a card dropped into `status`, where the board showed the
 * column as `ids`. Others may have moved or deleted cards during the drag, so
 * it goes right below the nearest card above it that is still there, else
 * right above the nearest one below.
 */
export function dropPosition(
    tasks: ReadonlyArray<PlacedTask>,
    status: TaskStatus,
    ids: readonly string[],
    activeId: string,
): number {
    const column = tasks
        .filter((task) => task.status === status && task.id !== activeId)
        .sort(byPosition);
    const rankOf = (id: string) => column.findIndex((task) => task.id === id);
    const isThere = (id: string) => rankOf(id) !== -1;
    const index = ids.indexOf(activeId);

    const above = ids.slice(0, index).reverse().find(isThere);
    if (above !== undefined) {
        const rank = rankOf(above);
        return positionBetween(
            column[rank]?.position,
            column[rank + 1]?.position,
        );
    }
    const below = ids.slice(index + 1).find(isThere);
    if (below !== undefined) {
        const rank = rankOf(below);
        return positionBetween(
            column[rank - 1]?.position,
            column[rank]?.position,
        );
    }
    return positionBetween(column.at(-1)?.position, undefined);
}

type Edges = Pick<ClientRect, "left" | "right" | "top" | "bottom">;

function overlapArea(a: Edges, b: Edges): number {
    const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return width > 0 && height > 0 ? width * height : 0;
}

/**
 * The column under most of the dragged card wins, wherever on the card it was
 * grabbed. Each column counts as a lane the full height of the board, since a
 * short column's well ends well above the longest one. Inside that column the
 * card whose centre is nearest picks the slot, and an empty column is its own
 * target.
 *
 * Built-in strategies get this wrong on a board: `closestCorners` lets the
 * dragged card's own slot and its tall column's far corners skew the result,
 * and `rectIntersection` scores intersection over union, which penalises the
 * column for being large.
 */
export const columnOverlapCollision: CollisionDetection = (args) => {
    const { collisionRect, droppableContainers, droppableRects } = args;

    const lanes = droppableContainers.flatMap((container) => {
        const status = taskStatusSchema.safeParse(container.id);
        const rect = droppableRects.get(container.id);
        return status.success && rect ? [{ status: status.data, rect }] : [];
    });
    const top = Math.min(...lanes.map((lane) => lane.rect.top));
    const bottom = Math.max(...lanes.map((lane) => lane.rect.bottom));

    let column: TaskStatus | null = null;
    let largest = 0;
    for (const { status, rect } of lanes) {
        const area = overlapArea({ ...rect, top, bottom }, collisionRect);
        if (area > largest) {
            largest = area;
            column = status;
        }
    }
    if (!column) return [];

    const cards = droppableContainers.filter(
        (container) =>
            hasSortableData(container) &&
            container.data.current.sortable.containerId === column,
    );
    if (cards.length === 0) return [{ id: column }];

    return closestCenter({ ...args, droppableContainers: cards });
};

/**
 * Left and Right move a card to the neighbouring column at the same height;
 * Up and Down reorder within a column. The library's own getter picks "the
 * next droppable to the right" by left edge, which the tilted drag overlay
 * makes match cards in the same column.
 */
export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (
    event,
    args,
) => {
    const step =
        event.code === KeyboardCode.Right
            ? 1
            : event.code === KeyboardCode.Left
              ? -1
              : 0;
    if (step === 0) return sortableKeyboardCoordinates(event, args);

    event.preventDefault();
    const { active, collisionRect, droppableContainers, droppableRects } =
        args.context;
    if (!active || !collisionRect) return undefined;

    const activeContainer = droppableContainers.get(active.id);
    if (!hasSortableData(activeContainer)) return undefined;
    const current = taskStatusSchema.safeParse(
        activeContainer.data.current.sortable.containerId,
    );
    if (!current.success) return undefined;

    const next = COLUMN_ORDER[COLUMN_ORDER.indexOf(current.data) + step];
    const rect = next ? droppableRects.get(next) : undefined;
    if (!rect) return undefined;

    return {
        x: rect.left + (rect.width - collisionRect.width) / 2,
        y: args.currentCoordinates.y,
    };
};
