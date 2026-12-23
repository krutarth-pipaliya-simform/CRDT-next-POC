import type {
    Task,
    TaskPriority,
    TaskStatus,
    User,
    WorkspaceMember,
} from "@prisma/client";

export type TaskWithAssignee = Task & {
    assignee:
        | (WorkspaceMember & {
              user: Pick<User, "id" | "name" | "email" | "image">;
          })
        | null;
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
    /** The task no longer exists, so there is nothing left to change. */
    code?: "NOT_FOUND";
}

/** The answer to every write whose task is gone. */
export const TASK_GONE: TaskWriteFailure = {
    success: false,
    code: "NOT_FOUND",
    error: "This task has already been deleted.",
};

export function isTaskGone(result: { success: boolean; code?: string }) {
    return !result.success && result.code === TASK_GONE.code;
}
