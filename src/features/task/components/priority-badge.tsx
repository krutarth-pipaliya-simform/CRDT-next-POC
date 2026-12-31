"use client";

import { useRef, useState, useTransition } from "react";
import type { TaskPriority } from "@prisma/client";
import { toast } from "sonner";

import { PriorityLabel } from "@/components/paddock/paddock-pills";
import { settleAction } from "@/features/pwa/lib/action-failure";
import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { cn } from "@/lib/cn";

import {
    setTaskPriorityAction,
    type SetTaskPriorityResult,
} from "../actions/set-task-priority";
import type { TaskWithAssignee } from "../types";
import { isTaskGone, PRIORITY_CYCLE, TASK_PRIORITY_LABELS } from "../types";

export interface PriorityBadgeProps {
    taskId: string;
    priority: TaskPriority;
    /** Who the page was opened as; a save is refused for anyone else. */
    currentUserId: string;
    canEdit?: boolean;
    onTaskUpdated?: (task: TaskWithAssignee) => void;
    /** The task turned out to be deleted already. */
    onTaskDeleted?: (taskId: string) => void;
    className?: string;
}

/** How long clicking must pause before the chosen priority is saved. */
const SAVE_DELAY_MS = 500;

/**
 * Priority is weight, not identity, so it is set in bold text rather than a
 * chip, and never in a person's hue. `PriorityLabel` owns the treatment; this
 * adds the click-to-cycle control around it for people who can edit.
 *
 * Each click moves the label at once, but only where the clicking stops is
 * saved: going from Low to Urgent is three clicks and one request. A choice
 * made while a save runs is saved after it, so the last one always wins.
 */
export function PriorityBadge({
    taskId,
    priority,
    currentUserId,
    canEdit = false,
    onTaskUpdated,
    onTaskDeleted,
    className,
}: PriorityBadgeProps) {
    // The clicked value, shown until its save has been answered.
    const [pending, setPending] = useState<TaskPriority | null>(null);
    const [, startTransition] = useTransition();

    const shown = pending ?? priority;

    /** The last choice to save. */
    const wantedRef = useRef(priority);
    const isSavingRef = useRef(false);
    /**
     * The `priority` shown when a save last failed. It may have reached the
     * server all the same, so that value is not trusted until it changes.
     */
    const doubtedRef = useRef<TaskPriority | null>(null);

    /** Saves until the server has the last choice, one request at a time. */
    async function saveWanted() {
        // What the server has, or null when that is not known.
        let stored: TaskPriority | null =
            priority === doubtedRef.current ? null : priority;
        while (wantedRef.current !== stored) {
            const target: TaskPriority = wantedRef.current;
            const result: SetTaskPriorityResult = await settleAction(
                setTaskPriorityAction({
                    taskId,
                    userId: currentUserId,
                    priority: target,
                }),
                {
                    name: "[task] priority",
                    outcome: "the priority was not saved",
                    check: "Reload the page to see it.",
                },
            );
            if (result.success) {
                stored = result.data.priority;
                doubtedRef.current = null;
                onTaskUpdated?.(result.data);
                continue;
            }
            // `priority` is from when the loop began; a save since is newer.
            doubtedRef.current = stored ?? doubtedRef.current ?? priority;
            stored = null;
            const isGone = isTaskGone(result);
            if (isGone) onTaskDeleted?.(taskId);
            const isFinal =
                isGone || ("code" in result && result.code === "other_user");
            if (isFinal || wantedRef.current === target) {
                toast.error(result.error);
                break;
            }
            // Chosen again meanwhile: try that.
        }
        // Unless it was clicked again meanwhile.
        setPending((current) =>
            current === wantedRef.current ? null : current,
        );
    }

    const save = useDebouncedCallback(
        (target: TaskPriority) => {
            wantedRef.current = target;
            // The running save goes on with it.
            if (isSavingRef.current) return;
            isSavingRef.current = true;
            startTransition(async () => {
                try {
                    await saveWanted();
                } finally {
                    isSavingRef.current = false;
                }
            });
        },
        SAVE_DELAY_MS,
        { flushOnUnmount: true },
    );

    function handleCycle() {
        if (!canEdit) return;
        const next = PRIORITY_CYCLE[shown];
        setPending(next);
        save.schedule(next);
    }

    if (!canEdit) {
        return (
            <PriorityLabel
                priority={shown}
                className={cn("select-none", className)}
            />
        );
    }

    // The 44px hit area is pulled back into the line with negative margins,
    // so the row stays tight while the target stays reachable.
    return (
        <button
            type="button"
            onClick={handleCycle}
            title="Click to cycle priority"
            aria-label={`Current priority: ${TASK_PRIORITY_LABELS[shown]}. Click to change.`}
            className={cn(
                "group/priority -mx-1 -my-3 inline-flex min-h-11 cursor-pointer items-center rounded-paddock px-1 select-none",
                className,
            )}
        >
            <PriorityLabel
                priority={shown}
                className="underline-offset-[3px] group-hover/priority:underline"
            />
        </button>
    );
}
