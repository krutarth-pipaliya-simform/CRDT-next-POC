import type { ReactNode } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import type { PaddockSelectOption } from "@/components/paddock/paddock-field";
import { Tag } from "@/components/paddock/tag";
import { cn } from "@/lib/cn";
import { taskPrioritySchema } from "@/schemas/task";

import type { TaskEditField } from "../lib/task-edit";
import {
    COLUMN_ORDER,
    TASK_PRIORITY_LABELS,
    TASK_STATUS_LABELS,
} from "../types";

/** Pieces shared by the create and detail dialogs, so both read as one form. */

export const TASK_STATUS_OPTIONS: PaddockSelectOption[] = COLUMN_ORDER.map(
    (status) => ({ value: status, label: TASK_STATUS_LABELS[status] }),
);

export const TASK_PRIORITY_OPTIONS: PaddockSelectOption[] =
    taskPrioritySchema.options.map((priority) => ({
        value: priority,
        label: TASK_PRIORITY_LABELS[priority],
    }));

export interface TaskFieldProps {
    /** The control's id. Omit for a read-only value, which has no control. */
    htmlFor?: string;
    label: string;
    children: ReactNode;
    className?: string;
}

/**
 * A field whose control is not a Paddock input (the assignee picker, a
 * read-only value), labelled the same way `PaddockInput` labels its own.
 */
export function TaskField({
    htmlFor,
    label,
    children,
    className,
}: TaskFieldProps) {
    return (
        <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
            {htmlFor ? (
                <label htmlFor={htmlFor} className="w-fit">
                    <Tag tone="ink">{label}</Tag>
                </label>
            ) : (
                <Tag as="p" tone="ink">
                    {label}
                </Tag>
            )}
            {children}
        </div>
    );
}

export interface TaskFormErrorProps {
    message: string;
}

/** A failed save, said in a sentence and announced as it appears. */
export function TaskFormError({ message }: TaskFormErrorProps) {
    return (
        <p
            role="alert"
            className="m-0 mb-4 rounded-[10px] border-[1.5px] border-paddock-danger px-4 py-3 text-sm font-semibold text-paddock-danger"
        >
            {message}
        </p>
    );
}

const FIELD_NAMES: Record<TaskEditField, string> = {
    title: "Task title",
    description: "Description",
    status: "Column",
    priority: "Priority",
    assigneeId: "Assignee",
    dueDate: "Due date",
};

export interface TaskClashesProps {
    /** A save was just refused because of these. */
    wasRefused: boolean;
    clashes: { field: TaskEditField; theirs: string }[];
    onUseTheirs: (field: TaskEditField) => void;
    onKeepMine: (field: TaskEditField) => void;
}

/** Fields two people changed at once: theirs is shown, yours stays in the form. */
export function TaskClashes({
    wasRefused,
    clashes,
    onUseTheirs,
    onKeepMine,
}: TaskClashesProps) {
    return (
        <div
            role="alert"
            className="mb-4 rounded-[10px] border-[1.5px] border-paddock-warning px-4 py-3 text-sm"
        >
            <p className="m-0 font-bold">
                {wasRefused
                    ? "Not saved yet: someone else changed this task too. Your version is still in the form. Save again to replace theirs."
                    : "Someone else changed this task while you were editing. Your version is still in the form."}
            </p>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
                {clashes.map(({ field, theirs }) => (
                    <li
                        key={field}
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5"
                    >
                        <span className="line-clamp-3 min-w-0 flex-1 basis-48 break-words">
                            <span className="font-semibold">
                                {FIELD_NAMES[field]}
                            </span>{" "}
                            is now “{theirs}”
                        </span>
                        <span className="flex shrink-0 gap-2">
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                size="sm"
                                onClick={() => onUseTheirs(field)}
                            >
                                <span>
                                    Use theirs
                                    <span className="sr-only">
                                        {" "}
                                        for {FIELD_NAMES[field].toLowerCase()}
                                    </span>
                                </span>
                            </PaddockButton>
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                size="sm"
                                onClick={() => onKeepMine(field)}
                            >
                                <span>
                                    Keep mine
                                    <span className="sr-only">
                                        {" "}
                                        for {FIELD_NAMES[field].toLowerCase()}
                                    </span>
                                </span>
                            </PaddockButton>
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
