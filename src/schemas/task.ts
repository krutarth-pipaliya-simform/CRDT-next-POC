import { z } from "zod";

import { DUE_DATE_ERROR, parseDueDate } from "@/lib/due-date";
import { pageUserIdSchema } from "./page-user";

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

/** A new task from an open page. */
export const createTaskFromPageSchema = createTaskSchema.extend({
    userId: pageUserIdSchema,
});

/** Body of `POST /api/sync/tasks`: one task from the offline outbox. */
export const syncTaskSchema = createTaskSchema.extend({
    clientKey: z.uuid("Invalid client key"),
    /** Who wrote the task. */
    userId: pageUserIdSchema,
});

/**
 * Beyond this a float no longer holds the small gaps between cards. Real
 * boards stay far inside it.
 */
const POSITION_LIMIT = 2 ** 40;
const taskPositionSchema = z.number().min(-POSITION_LIMIT).max(POSITION_LIMIT);

export const updateTaskSchema = z.object({
    userId: pageUserIdSchema,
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
    position: taskPositionSchema.optional(),
    /**
     * The changed fields as the form first read them. A field someone else
     * changed since is refused instead of overwritten.
     */
    base: z
        .object({
            title: storableText(),
            description: storableText(),
            status: taskStatusSchema,
            priority: taskPrioritySchema,
            assigneeId: storableText(),
            dueDate: z.string(),
        })
        .partial()
        .optional(),
});

export const moveTaskSchema = z.object({
    userId: pageUserIdSchema,
    taskId: z.string().min(1, "Task ID is required"),
    status: taskStatusSchema,
    /** Where the sender's board shows it; the neighbours below decide. */
    position: taskPositionSchema,
    aboveId: z.string().optional(),
    belowId: z.string().optional(),
});

export const setTaskPrioritySchema = z.object({
    userId: pageUserIdSchema,
    taskId: z.string().min(1, "Task ID is required"),
    priority: taskPrioritySchema,
});

export const deleteTaskSchema = z.object({
    userId: pageUserIdSchema,
    taskId: z.string().min(1, "Task ID is required"),
});

/** A task in a frame of the board's live stream (dates arrive as text). */
const boardFrameTaskSchema = z.object({
    id: z.string().min(1),
    title: z.string(),
    description: z.string().nullable(),
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    position: z.number(),
    dueDate: z.coerce.date().nullable(),
    completedAt: z.coerce.date().nullable(),
    assigneeId: z.string().nullable(),
    workspaceId: z.string().min(1),
    clientKey: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    assignee: z
        .object({
            id: z.string(),
            userId: z.string(),
            user: z.object({
                id: z.string(),
                name: z.string(),
                image: z.string().nullable(),
            }),
        })
        .nullable(),
});

/** The whole board, sent whenever the stream (re)opens. */
export const boardFrameSchema = z.object({
    tasks: z.array(boardFrameTaskSchema),
});

/** Tasks that changed, and the ids of those that no longer exist. */
export const boardChangesFrameSchema = z.object({
    tasks: z.array(boardFrameTaskSchema),
    removedIds: z.array(z.string()),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type CreateTaskFormInput = z.input<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;
export type DeleteTaskInput = z.infer<typeof deleteTaskSchema>;
