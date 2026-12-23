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
import { isNetworkError } from "@/features/pwa/lib/action-failure";
import { queueTask } from "@/features/pwa/lib/outbox";
import {
    canQueueOffline,
    requestReplay,
} from "@/features/pwa/lib/worker-client";
import { createUuid } from "@/lib/create-uuid";
import { DUE_DATE_MAX, DUE_DATE_MIN } from "@/lib/due-date";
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
    /** Whose offline outbox keeps the task when there is no connection. */
    currentUserId: string;
    members: MemberOption[];
    open: boolean;
    onOpenChange: (open: boolean) => void;
    defaultStatus?: TaskStatus;
    onTaskCreated?: (task: TaskWithAssignee) => void;
}

/** Handed back after a failure: React empties the form after every submit. */
interface TypedFields {
    title: string;
    description: string;
    dueDate: string;
}

const NOTHING_TYPED: TypedFields = { title: "", description: "", dueDate: "" };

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
            const result = await createTaskAction(input);
            return result.success
                ? { status: "created", task: result.data }
                : { status: "error", error: result.error };
        } catch (error) {
            unstable_rethrow(error);
            if (!isNetworkError(error)) {
                console.error("[task] create failed", error);
                return {
                    status: "error",
                    error: "The task could not be created because of a server problem. Try again in a moment.",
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

function textField(formData: FormData, name: string): string {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
}

export function CreateTaskDialog({
    workspaceId,
    currentUserId,
    members,
    open,
    onOpenChange,
    defaultStatus = "TODO",
    onTaskCreated,
}: CreateTaskDialogProps) {
    const [selectedAssignee, setSelectedAssignee] = useState<string | null>(
        null,
    );
    const [priority, setPriority] = useState<TaskPriority>("MEDIUM");
    const [status, setStatus] = useState<TaskStatus>(defaultStatus);
    const attemptRef = useRef<{ content: string; clientKey: string } | null>(
        null,
    );

    const [state, formAction, isPending] = useActionState(
        async (
            prev: { error: string | null; key: number; typed: TypedFields },
            formData: FormData,
        ) => {
            const typed: TypedFields = {
                title: textField(formData, "title"),
                description: textField(formData, "description"),
                dueDate: textField(formData, "dueDate"),
            };
            const input = {
                ...typed,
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
            const result = await submitTask(currentUserId, {
                ...input,
                clientKey: attemptRef.current.clientKey,
            });
            if (result.status === "error") {
                return { error: result.error, key: prev.key, typed };
            }

            attemptRef.current = null;
            if (result.status === "created") {
                onTaskCreated?.(result.task);
            } else {
                toast("Task saved on this device", {
                    description: "It will be created when you are back online.",
                });
            }
            setSelectedAssignee(null);
            setPriority("MEDIUM");
            setStatus(defaultStatus);

            startTransition(() => {
                onOpenChange(false);
            });

            return { error: null, key: prev.key + 1, typed: NOTHING_TYPED };
        },
        { error: null, key: 0, typed: NOTHING_TYPED },
    );

    function handleClose() {
        if (isPending) return;
        onOpenChange(false);
    }

    return (
        <PaddockDialog
            open={open}
            onClose={handleClose}
            titleSerif="New"
            titleHeavy="task"
        >
            <form action={formAction} className="flex flex-col">
                {state.error && <TaskFormError message={state.error} />}

                <div
                    key={state.key}
                    className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2"
                >
                    <PaddockInput
                        id="task-title"
                        name="title"
                        defaultValue={state.typed.title}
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
                        defaultValue={state.typed.description}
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
                        defaultValue={state.typed.dueDate}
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
                        onClick={handleClose}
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
        </PaddockDialog>
    );
}
