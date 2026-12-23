import { z } from "zod";

import { DUE_DATE_ERROR, parseDueDate } from "@/lib/due-date";

export const taskStatusSchema = z.enum([
    "BACKLOG",
    "TODO",
    "IN_PROGRESS",
    "REVIEW",
    "DONE",
]);
export type TaskStatusValue = z.infer<typeof taskStatusSchema>;

export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
export type TaskPriorityValue = z.infer<typeof taskPrioritySchema>;

/** A calendar day (`YYYY-MM-DD`), or blank for no due date. */
const dueDateSchema = z
    .string()
    .trim()
    .refine((value) => value === "" || parseDueDate(value) !== null, {
        message: DUE_DATE_ERROR,
    });

/**
 * PostgreSQL text cannot hold a NUL character, so one would fail on every
 * write; say so before it gets there.
 */
function storableText() {
    return z.string().refine((value) => !value.includes("\0"), {
        message: "Remove the unsupported character from the text",
    });
}

export const createTaskSchema = z.object({
    workspaceId: storableText().min(1, "Workspace ID is required"),
    title: storableText()
        .trim()
        .min(1, "Title is required")
        .max(200, "Title cannot exceed 200 characters"),
    description: storableText()
        .trim()
        .max(2000, "Description cannot exceed 2000 characters")
        .optional()
        .or(z.literal("")),
    status: taskStatusSchema.default("TODO"),
    priority: taskPrioritySchema.default("MEDIUM"),
    assigneeId: storableText().optional().or(z.literal("")),
    dueDate: dueDateSchema.optional(),
    /** Makes a repeated send of the same form create one task. */
    clientKey: z.uuid("Invalid client key").optional(),
});

/** Body of `POST /api/sync/tasks`: one task from the offline outbox. */
export const syncTaskSchema = createTaskSchema.extend({
    clientKey: z.uuid("Invalid client key"),
    /** Who wrote the task; refused when someone else is signed in now. */
    userId: z.string().min(1, "User ID is required"),
});

export const updateTaskSchema = z.object({
    taskId: z.string().min(1, "Task ID is required"),
    title: storableText()
        .trim()
        .min(1, "Title is required")
        .max(200, "Title cannot exceed 200 characters")
        .optional(),
    description: storableText()
        .trim()
        .max(2000, "Description cannot exceed 2000 characters")
        .optional()
        .or(z.literal("")),
    status: taskStatusSchema.optional(),
    priority: taskPrioritySchema.optional(),
    assigneeId: storableText().nullable().optional(),
    dueDate: dueDateSchema.nullable().optional(),
    position: z.number().optional(),
});

export const moveTaskSchema = z.object({
    taskId: z.string().min(1, "Task ID is required"),
    status: taskStatusSchema,
    position: z.number(),
});

export const setTaskPrioritySchema = z.object({
    taskId: z.string().min(1, "Task ID is required"),
    priority: taskPrioritySchema,
});

export const deleteTaskSchema = z.object({
    taskId: z.string().min(1, "Task ID is required"),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type CreateTaskFormInput = z.input<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;
export type DeleteTaskInput = z.infer<typeof deleteTaskSchema>;
