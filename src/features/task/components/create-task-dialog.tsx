"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import type { TaskPriority, TaskStatus } from "@prisma/client";

import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import {
    PaddockInput,
    PaddockSelect,
    PaddockTextarea,
} from "@/components/paddock/paddock-field";
import { isNetworkError } from "@/lib/network-error";
import { reportCallFailure } from "@/lib/report-error";
import { describeCallFailure } from "@/features/pwa/lib/action-failure";
import { queueTask } from "@/features/pwa/lib/outbox";
import {
    canQueueOffline,
    requestReplay,
} from "@/features/pwa/lib/worker-client";
import { createUuid } from "@/lib/create-uuid";
import { DUE_DATE_MAX, DUE_DATE_MIN } from "@/lib/due-date";
import { textField } from "@/lib/text-field";
import {
    taskPrioritySchema,
    taskStatusSchema,
    type CreateTaskFormInput,
} from "@/schemas/task";

import { createTaskAction } from "../actions/create-task";
import type { TaskWithAssignee } from "../types";
import { AssigneePicker, type MemberOption } from "./assignee-picker";
import {
    TASK_PRIORITY_OPTIONS,
    TASK_STATUS_OPTIONS,
    TaskField,
    TaskFormError,
} from "./task-form-parts";

export interface CreateTaskDialogProps {
    workspaceId: string;
    /** Who writes the task; their offline outbox keeps it without a connection. */
    currentUserId: string;
    members: MemberOption[];
    open: boolean;
    onOpenChange: (open: boolean) => void;
    defaultStatus?: TaskStatus;
    onTaskCreated?: (task: TaskWithAssignee) => void;
}

type SubmitResult =
    | { status: "created"; task: TaskWithAssignee }
    | { status: "queued" }
    | { status: "error"; error: string };

/**
 * Creates the task, or keeps it in the offline outbox when the request never
 * got an answer. The same `clientKey` goes with both, so a task the server
 * did create before the connection dropped is not created twice.
 */
async function submitTask(
    userId: string,
    input: CreateTaskFormInput & { clientKey: string },
): Promise<SubmitResult> {
    if (navigator.onLine) {
        try {
            const result = await createTaskAction({ ...input, userId });
            return result.success
                ? { status: "created", task: result.data }
                : { status: "error", error: result.error };
        } catch (error) {
            unstable_rethrow(error);
            if (!isNetworkError(error)) {
                reportCallFailure("[task] create call failed", error);
                return {
                    status: "error",
                    // Sent again unchanged, it is the same task: see `clientKey`.
                    error: describeCallFailure(error, false, {
                        outcome: "the task was not created",
                        check: "It is safe to try again without changing it.",
                        hasText: true,
                    }),
                };
            }
        }
    }

    if (!(await canQueueOffline().catch(() => false))) {
        return {
            status: "error",
            error: "You are offline. Your text is still here; try again when you are connected.",
        };
    }
    const queued = await queueTask(userId, input);
    if (!queued.success) return { status: "error", error: queued.error };

    void requestReplay(userId).catch(() => undefined);
    return { status: "queued" };
}

interface CreateTaskFormProps extends Omit<
    CreateTaskDialogProps,
    "open" | "onOpenChange"
> {
    defaultStatus: TaskStatus;
    onClose: () => void;
    /** A request is running; closing now would lose its answer. */
    onBusyChange: (isBusy: boolean) => void;
}

/** Mounted while the dialog is open, so closing it clears everything typed. */
function CreateTaskForm({
    workspaceId,
    currentUserId,
    members,
    defaultStatus,
    onTaskCreated,
    onClose,
    onBusyChange,
}: CreateTaskFormProps) {
    const [selectedAssignee, setSelectedAssignee] = useState<string | null>(
        null,
    );
    const [priority, setPriority] = useState<TaskPriority>("MEDIUM");
    const [status, setStatus] = useState<TaskStatus>(defaultStatus);
    const attemptRef = useRef<{ content: string; clientKey: string } | null>(
        null,
    );

    const [state, formAction, isPending] = useActionState(
        async (_previous: { error: string | null }, formData: FormData) => {
            const input = {
                title: textField(formData, "title"),
                description: textField(formData, "description"),
                dueDate: textField(formData, "dueDate"),
                workspaceId,
                status,
                priority,
                assigneeId: selectedAssignee ?? "",
            };
            // Sending the same text again is the same task; anything else is
            // a new one, even if the last attempt failed.
            const content = JSON.stringify(input);
            if (attemptRef.current?.content !== content) {
                attemptRef.current = {
                    content,
                    clientKey: createUuid(),
                };
            }
            onBusyChange(true);
            const result = await submitTask(currentUserId, {
                ...input,
                clientKey: attemptRef.current.clientKey,
            });
            onBusyChange(false);
            if (result.status === "error") return { error: result.error };

            if (result.status === "created") {
                onTaskCreated?.(result.task);
            } else {
                toast("Task saved on this device", {
                    description: "It will be created when you are back online.",
                });
            }
            startTransition(onClose);
            return { error: null };
        },
        { error: null },
    );

    return (
        // Not `action`: React resets a form after an action, which would
        // drop the text and show the first option of every select.
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (isPending) return;
                const formData = new FormData(event.currentTarget);
                startTransition(() => formAction(formData));
            }}
            className="flex flex-col"
        >
            {state.error && <TaskFormError message={state.error} />}

            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
                <PaddockInput
                    id="task-title"
                    name="title"
                    label="Task title"
                    placeholder="e.g. Implement real-time notifications"
                    required
                    data-autofocus
                    maxLength={200}
                    wrapperClassName="sm:col-span-2"
                />

                <PaddockTextarea
                    id="task-description"
                    name="description"
                    label="Description"
                    rows={3}
                    placeholder="Add context, details, or checklist..."
                    maxLength={2000}
                    wrapperClassName="sm:col-span-2"
                />

                <PaddockSelect
                    id="task-status"
                    label="Column"
                    options={TASK_STATUS_OPTIONS}
                    value={status}
                    onChange={(e) => {
                        const parsed = taskStatusSchema.safeParse(
                            e.target.value,
                        );
                        if (parsed.success) setStatus(parsed.data);
                    }}
                />

                <PaddockSelect
                    id="task-priority"
                    label="Priority"
                    options={TASK_PRIORITY_OPTIONS}
                    value={priority}
                    onChange={(e) => {
                        const parsed = taskPrioritySchema.safeParse(
                            e.target.value,
                        );
                        if (parsed.success) setPriority(parsed.data);
                    }}
                />

                <TaskField htmlFor="task-assignee" label="Assignee">
                    <AssigneePicker
                        id="task-assignee"
                        members={members}
                        selectedMemberId={selectedAssignee}
                        onChange={setSelectedAssignee}
                    />
                </TaskField>

                <PaddockInput
                    id="task-due-date"
                    name="dueDate"
                    type="date"
                    label="Due date"
                    min={DUE_DATE_MIN}
                    max={DUE_DATE_MAX}
                    className="cursor-pointer"
                />
            </div>

            {/* Actions */}
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-paddock-rule pt-4.5">
                <PaddockButton
                    variant="outline"
                    voice="plain"
                    onClick={onClose}
                    disabled={isPending}
                >
                    Cancel
                </PaddockButton>
                <PaddockButton
                    type="submit"
                    variant="primary"
                    disabled={isPending}
                >
                    {isPending ? "Creating…" : "Create task"}
                </PaddockButton>
            </div>
        </form>
    );
}

export function CreateTaskDialog({
    open,
    onOpenChange,
    defaultStatus = "TODO",
    ...formProps
}: CreateTaskDialogProps) {
    const isBusyRef = useRef(false);

    return (
        <PaddockDialog
            open={open}
            onClose={() => {
                if (!isBusyRef.current) onOpenChange(false);
            }}
            titleSerif="New"
            titleHeavy="task"
        >
            <CreateTaskForm
                {...formProps}
                defaultStatus={defaultStatus}
                onClose={() => onOpenChange(false)}
                onBusyChange={(isBusy) => {
                    isBusyRef.current = isBusy;
                }}
            />
        </PaddockDialog>
    );
}
