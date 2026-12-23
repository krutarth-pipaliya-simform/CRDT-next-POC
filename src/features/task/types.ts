import type { Task, TaskPriority, TaskStatus } from "@prisma/client";

/** Someone on the board. `name` is a ready label from `personLabel`. */
export interface BoardPerson {
    id: string;
    name: string;
    image: string | null;
}

export type TaskWithAssignee = Task & {
    /** `id` is the membership's id, `userId` the person's. */
    assignee: { id: string; userId: string; user: BoardPerson } | null;
};

export type TasksByStatus = Record<TaskStatus, TaskWithAssignee[]>;

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
    BACKLOG: "Backlog",
    TODO: "To do",
    IN_PROGRESS: "In progress",
    REVIEW: "Review",
    DONE: "Completed",
} as const;

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
    LOW: "Low",
    MEDIUM: "Medium",
    HIGH: "High",
    URGENT: "Urgent",
} as const;

export const PRIORITY_CYCLE: Record<TaskPriority, TaskPriority> = {
    LOW: "MEDIUM",
    MEDIUM: "HIGH",
    HIGH: "URGENT",
    URGENT: "LOW",
} as const;

export const COLUMN_ORDER: TaskStatus[] = [
    "BACKLOG",
    "TODO",
    "IN_PROGRESS",
    "REVIEW",
    "DONE",
];

/** Why a task write failed, for a client that acts on it. */
export interface TaskWriteFailure {
    success: false;
    error: string;
    /**
     * NOT_FOUND: the task no longer exists, so nothing is left to change.
     * other_user: the page was opened by someone else than is logged in.
     */
    code?: "NOT_FOUND" | "other_user";
}

/** The answer to every write whose task is gone. */
export const TASK_GONE: TaskWriteFailure = {
    success: false,
    code: "NOT_FOUND",
    error: "This task has already been deleted.",
};

/** The answer to every write from a page someone else opened. */
export const TASK_OTHER_USER: TaskWriteFailure = {
    success: false,
    code: "other_user",
    error: "Not saved: someone else is logged in on this browser now. Copy anything you need, then reload the page.",
};

export function isTaskGone(result: { success: boolean; code?: string }) {
    return !result.success && result.code === TASK_GONE.code;
}
