"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";

import { PaddockAvatar } from "@/components/paddock/paddock-avatar";
import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import {
    PaddockInput,
    PaddockSelect,
    PaddockTextarea,
} from "@/components/paddock/paddock-field";
import { PriorityLabel, StatusPill } from "@/components/paddock/paddock-pills";
import { SAFE_TO_RETRY, settleAction } from "@/features/pwa/lib/action-failure";
import { DUE_DATE_MAX, DUE_DATE_MIN, formatDueDate } from "@/lib/due-date";
import { taskPrioritySchema, taskStatusSchema } from "@/schemas/task";

import { deleteTaskAction } from "../actions/delete-task";
import { updateTaskAction } from "../actions/update-task";
import {
    conflictingFields,
    TASK_EDIT_FIELDS,
    toTaskValues,
    type TaskEditField,
    type TaskValues,
} from "../lib/task-edit";
import type { TaskWithAssignee } from "../types";
import { isTaskGone, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "../types";
import { AssigneePicker, type MemberOption } from "./assignee-picker";
import {
    TASK_PRIORITY_OPTIONS,
    TASK_STATUS_OPTIONS,
    TaskClashes,
    TaskField,
    TaskFormError,
} from "./task-form-parts";

export interface TaskDetailDialogProps {
    task: TaskWithAssignee | null;
    /** Who the page was opened as; a save is refused for anyone else. */
    currentUserId: string;
    members: MemberOption[];
    open: boolean;
    onOpenChange: (open: boolean) => void;
    canEdit?: boolean;
    /** Someone deleted the task while the dialog was open. */
    isDeleted?: boolean;
    onTaskUpdated?: (task: TaskWithAssignee) => void;
    onTaskDeleted?: (taskId: string) => void;
}

interface TaskDetailFormProps {
    task: TaskWithAssignee;
    currentUserId: string;
    members: MemberOption[];
    canEdit: boolean;
    isDeleted: boolean;
    onClose: () => void;
    /** A request is running; closing now would lose its answer. */
    onBusyChange: (isBusy: boolean) => void;
    onTaskUpdated?: (task: TaskWithAssignee) => void;
    onTaskDeleted?: (taskId: string) => void;
}

function TaskDetailForm({
    task,
    currentUserId,
    members,
    canEdit,
    isDeleted,
    onClose,
    onBusyChange,
    onTaskUpdated,
    onTaskDeleted,
}: TaskDetailFormProps) {
    // Only what this person typed is kept here. Every other field shows the
    // task as it is now, so a teammate's edit appears in the open form.
    const [drafts, setDrafts] = useState<Partial<TaskValues>>({});
    // What each drafted field said when this person started changing it.
    const [bases, setBases] = useState<Partial<TaskValues>>({});
    // Fields a save was refused for; saving again replaces them.
    const [refused, setRefused] = useState<TaskEditField[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

    const current = toTaskValues(task);
    const values = { ...current, ...drafts };
    // The field is blank for a stored date it cannot show, so say what is
    // stored and offer to remove it: a blank field cannot be cleared.
    const unshownDueDate =
        task.dueDate && !values.dueDate && !current.dueDate
            ? formatDueDate(task.dueDate)
            : null;
    const removesDueDate = drafts.dueDate === "";
    const clashes = TASK_EDIT_FIELDS.filter(
        (field) =>
            conflictingFields(current, bases, drafts).includes(field) ||
            (refused.includes(field) &&
                drafts[field] !== undefined &&
                drafts[field] !== current[field]),
    );

    function edit<F extends TaskEditField>(field: F, value: TaskValues[F]) {
        const base = bases[field] ?? current[field];
        // An emptied date is saved even where the form showed none: the
        // stored one may be a date it cannot show.
        const removesDate = field === "dueDate" && value === "";
        if (value === base && !removesDate && !refused.includes(field)) {
            discard(field);
            return;
        }
        setDrafts((all) => ({ ...all, [field]: value }));
        setBases((all) => ({ ...all, [field]: base }));
    }

    /** Back to the task's own value. */
    function discard(field: TaskEditField) {
        const without = (all: Partial<TaskValues>): Partial<TaskValues> =>
            Object.fromEntries(
                Object.entries(all).filter(([name]) => name !== field),
            );
        setDrafts(without);
        setBases(without);
        setRefused((all) => all.filter((item) => item !== field));
    }

    /** The other version has been seen: saving may replace it. */
    function accept(fields: TaskEditField[], seen: TaskValues) {
        const known = Object.fromEntries(
            fields.map((field) => [field, seen[field]]),
        );
        setBases((all) => ({ ...all, ...known }));
    }

    function describe(field: TaskEditField): string {
        switch (field) {
            case "status":
                return TASK_STATUS_LABELS[current.status];
            case "priority":
                return TASK_PRIORITY_LABELS[current.priority];
            case "assigneeId":
                return assignee?.name ?? "Unassigned";
            case "dueDate":
                return current.dueDate
                    ? formatDueDate(current.dueDate)
                    : "empty";
            default:
                return current[field] || "empty";
        }
    }

    async function handleSave() {
        const changed = TASK_EDIT_FIELDS.filter(
            (field) =>
                (drafts[field] !== undefined &&
                    drafts[field] !== current[field]) ||
                (field === "dueDate" && removesDueDate),
        );
        if (changed.length === 0) {
            onClose();
            return;
        }
        const pick = (from: Partial<TaskValues>) =>
            Object.fromEntries(changed.map((field) => [field, from[field]]));

        setIsSaving(true);
        onBusyChange(true);
        setError(null);
        const result = await settleAction(
            updateTaskAction({
                taskId: task.id,
                userId: currentUserId,
                ...pick(drafts),
                base: pick(bases),
            }),
            {
                name: "[task] update",
                outcome: "your changes were not saved",
                check: SAFE_TO_RETRY,
                hasText: true,
            },
        );
        setIsSaving(false);
        onBusyChange(false);

        if (result.success) {
            onTaskUpdated?.(result.data);
            onClose();
        } else if ("code" in result && result.code === "CONFLICT") {
            onTaskUpdated?.(result.current);
            setRefused((all) => [...new Set([...all, ...result.fields])]);
            accept(result.fields, toTaskValues(result.current));
        } else if (isTaskGone(result)) {
            // The dialog stays, saying so, with the text still in it.
            onTaskDeleted?.(task.id);
        } else {
            setError(result.error);
        }
    }

    async function handleDelete() {
        if (isDeleting) return;
        setIsDeleting(true);
        onBusyChange(true);
        setError(null);

        const result = await settleAction(
            deleteTaskAction({ taskId: task.id, userId: currentUserId }),
            {
                name: "[task] delete",
                outcome: "the task was not deleted",
                check: SAFE_TO_RETRY,
            },
        );
        setIsDeleting(false);
        onBusyChange(false);

        if (result.success || isTaskGone(result)) {
            onTaskDeleted?.(task.id);
            onClose();
            if (!result.success) toast.info(result.error);
        } else {
            // In the dialog: a toast would sit behind it.
            setShowDeleteConfirm(false);
            setError(result.error);
        }
    }

    const assignee = task.assignee?.user ?? null;
    // Text typed before this person became a guest stays, to copy.
    const hasLostText = !canEdit && Boolean(drafts.title || drafts.description);

    return (
        // Not `action`: React resets a form after an action, which would show
        // the first option of every select while the state says otherwise.
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (canEdit && !isSaving && !isDeleted) void handleSave();
            }}
            className="flex flex-col"
        >
            {isDeleted ? (
                <TaskFormError
                    message={
                        Object.values(drafts).some(Boolean)
                            ? "This task was deleted while you had it open. Your changes cannot be saved, but the text is still here to copy."
                            : "This task was deleted while you had it open."
                    }
                />
            ) : null}
            {hasLostText && !isDeleted ? (
                <TaskFormError message="Your role changed, so you can no longer edit this task. Your changes cannot be saved, but the text is still here to copy." />
            ) : null}
            {error && canEdit && !isDeleted ? (
                <TaskFormError message={error} />
            ) : null}
            {clashes.length > 0 && canEdit && !isDeleted ? (
                <TaskClashes
                    wasRefused={refused.length > 0}
                    clashes={clashes.map((field) => ({
                        field,
                        theirs: describe(field),
                    }))}
                    onUseTheirs={discard}
                    onKeepMine={(field) => {
                        setRefused((all) =>
                            all.filter((item) => item !== field),
                        );
                        accept([field], current);
                    }}
                />
            ) : null}

            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
                {/* Title */}
                {canEdit || drafts.title ? (
                    <PaddockInput
                        id="detail-title"
                        name="title"
                        label="Task title"
                        value={values.title}
                        onChange={(e) => edit("title", e.target.value)}
                        readOnly={!canEdit}
                        required
                        maxLength={200}
                        wrapperClassName="sm:col-span-2"
                    />
                ) : (
                    <TaskField label="Task title" className="sm:col-span-2">
                        <p className="m-0 text-base font-bold">{task.title}</p>
                    </TaskField>
                )}

                {/* Description */}
                {canEdit || drafts.description ? (
                    <PaddockTextarea
                        id="detail-description"
                        name="description"
                        label="Description"
                        rows={4}
                        value={values.description}
                        onChange={(e) => edit("description", e.target.value)}
                        readOnly={!canEdit}
                        placeholder="Add description..."
                        maxLength={2000}
                        wrapperClassName="sm:col-span-2"
                    />
                ) : (
                    <TaskField label="Description" className="sm:col-span-2">
                        <p className="m-0 text-sm whitespace-pre-wrap text-paddock-subtle">
                            {task.description || "No description provided."}
                        </p>
                    </TaskField>
                )}

                {/* Column & Priority */}
                {canEdit ? (
                    <PaddockSelect
                        id="detail-status"
                        label="Column"
                        options={TASK_STATUS_OPTIONS}
                        value={values.status}
                        onChange={(e) => {
                            const parsed = taskStatusSchema.safeParse(
                                e.target.value,
                            );
                            if (parsed.success) edit("status", parsed.data);
                        }}
                    />
                ) : (
                    <TaskField label="Column">
                        <span>
                            <StatusPill status={task.status} />
                        </span>
                    </TaskField>
                )}

                {canEdit ? (
                    <PaddockSelect
                        id="detail-priority"
                        label="Priority"
                        options={TASK_PRIORITY_OPTIONS}
                        value={values.priority}
                        onChange={(e) => {
                            const parsed = taskPrioritySchema.safeParse(
                                e.target.value,
                            );
                            if (parsed.success) edit("priority", parsed.data);
                        }}
                    />
                ) : (
                    <TaskField label="Priority">
                        <PriorityLabel
                            priority={task.priority}
                            className="text-sm"
                        />
                    </TaskField>
                )}

                {/* Assignee & Due Date */}
                {canEdit ? (
                    <TaskField htmlFor="detail-assignee" label="Assignee">
                        <AssigneePicker
                            id="detail-assignee"
                            members={members}
                            selectedMemberId={values.assigneeId || null}
                            onChange={(id) => edit("assigneeId", id ?? "")}
                        />
                    </TaskField>
                ) : (
                    <TaskField label="Assignee">
                        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                            {assignee ? (
                                <PaddockAvatar
                                    person={assignee}
                                    size="sm"
                                    decorative
                                />
                            ) : null}
                            <span className="truncate">
                                {assignee?.name ?? "Unassigned"}
                            </span>
                        </span>
                    </TaskField>
                )}

                {canEdit ? (
                    <div className="flex flex-col items-start gap-1.5">
                        <PaddockInput
                            id="detail-due-date"
                            type="date"
                            label="Due date"
                            min={DUE_DATE_MIN}
                            max={DUE_DATE_MAX}
                            value={values.dueDate}
                            onChange={(e) => edit("dueDate", e.target.value)}
                            className="cursor-pointer"
                            wrapperClassName="w-full"
                            hint={
                                unshownDueDate
                                    ? removesDueDate
                                        ? `${unshownDueDate} will be removed when you save.`
                                        : `Saved as ${unshownDueDate}, which this field cannot show. Pick a new date or remove it.`
                                    : undefined
                            }
                        />
                        {unshownDueDate ? (
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                size="sm"
                                aria-describedby="detail-due-date-hint"
                                onClick={() =>
                                    removesDueDate
                                        ? discard("dueDate")
                                        : edit("dueDate", "")
                                }
                            >
                                {removesDueDate ? "Keep date" : "Remove date"}
                            </PaddockButton>
                        ) : null}
                    </div>
                ) : (
                    <TaskField label="Due date">
                        <span className="paddock-mono text-sm">
                            {task.dueDate
                                ? formatDueDate(task.dueDate)
                                : "None"}
                        </span>
                    </TaskField>
                )}
            </div>

            {/* Delete confirmation */}
            {showDeleteConfirm && canEdit && !isDeleted && (
                <div
                    role="alert"
                    className="mt-4.5 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border-[1.5px] border-paddock-danger px-4 py-3.5"
                >
                    <p className="m-0 font-bold text-paddock-danger">
                        Permanently delete this task?
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <PaddockButton
                            variant="outline"
                            voice="plain"
                            size="sm"
                            onClick={() => setShowDeleteConfirm(false)}
                            disabled={isDeleting}
                        >
                            Cancel
                        </PaddockButton>
                        <PaddockButton
                            variant="danger"
                            size="sm"
                            onClick={handleDelete}
                            disabled={isDeleting}
                        >
                            {isDeleting ? "Deleting…" : "Delete task"}
                        </PaddockButton>
                    </div>
                </div>
            )}

            {/* Actions */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-paddock-rule pt-4.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {canEdit && !showDeleteConfirm && !isDeleted ? (
                        <PaddockButton
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowDeleteConfirm(true)}
                            disabled={isSaving || isDeleting}
                            className="-ml-2 px-2 font-bold text-paddock-danger hover:bg-paddock-danger/8"
                        >
                            Delete
                        </PaddockButton>
                    ) : null}
                    <span className="paddock-mono text-xs text-paddock-subtle">
                        Created {new Date(task.createdAt).toLocaleString()}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <PaddockButton
                        variant="outline"
                        voice="plain"
                        onClick={onClose}
                        disabled={isSaving || isDeleting}
                    >
                        Close
                    </PaddockButton>
                    {canEdit && !isDeleted && (
                        <PaddockButton
                            type="submit"
                            variant="primary"
                            disabled={isSaving || isDeleting}
                        >
                            {isSaving ? "Saving…" : "Save changes"}
                        </PaddockButton>
                    )}
                </div>
            </div>
        </form>
    );
}

export function TaskDetailDialog({
    task,
    currentUserId,
    members,
    open,
    onOpenChange,
    canEdit = false,
    isDeleted = false,
    onTaskUpdated,
    onTaskDeleted,
}: TaskDetailDialogProps) {
    const isBusyRef = useRef(false);

    // The dialog stays mounted so closing it can hand focus back to the card;
    // only the form comes and goes with the selected task.
    return (
        <PaddockDialog
            open={open && task !== null}
            onClose={() => {
                if (!isBusyRef.current) onOpenChange(false);
            }}
            titleSerif={canEdit ? "Edit" : "Task"}
            titleHeavy={canEdit ? "task" : "details"}
        >
            {task ? (
                <TaskDetailForm
                    key={task.id}
                    task={task}
                    currentUserId={currentUserId}
                    members={members}
                    canEdit={canEdit}
                    isDeleted={isDeleted}
                    onClose={() => onOpenChange(false)}
                    onBusyChange={(isBusy) => {
                        isBusyRef.current = isBusy;
                    }}
                    onTaskUpdated={onTaskUpdated}
                    onTaskDeleted={onTaskDeleted}
                />
            ) : null}
        </PaddockDialog>
    );
}
