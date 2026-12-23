import type { TaskPriority, TaskStatus } from "@prisma/client";

import type { TaskWithAssignee } from "../types";

/** A task's editable fields as the edit form holds them. */
export interface TaskValues {
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    /** A membership id, or "" for nobody. */
    assigneeId: string;
    /** `YYYY-MM-DD`, or "" for no due date. */
    dueDate: string;
}

export type TaskEditField = keyof TaskValues;

export const TASK_EDIT_FIELDS: readonly TaskEditField[] = [
    "title",
    "description",
    "status",
    "priority",
    "assigneeId",
    "dueDate",
];

export function toTaskValues(
    task: Pick<TaskWithAssignee, TaskEditField>,
): TaskValues {
    return {
        title: task.title,
        description: task.description ?? "",
        status: task.status,
        priority: task.priority,
        assigneeId: task.assigneeId ?? "",
        dueDate: task.dueDate
            ? new Date(task.dueDate).toISOString().slice(0, 10)
            : "",
    };
}

/**
 * The fields in `changes` that someone else changed since the form read them
 * (`base`), unless they ended up at the same value.
 */
export function conflictingFields(
    current: TaskValues,
    base: Partial<TaskValues>,
    changes: Partial<TaskValues>,
): TaskEditField[] {
    return TASK_EDIT_FIELDS.filter(
        (field) =>
            changes[field] !== undefined &&
            base[field] !== undefined &&
            current[field] !== base[field] &&
            current[field] !== changes[field],
    );
}
