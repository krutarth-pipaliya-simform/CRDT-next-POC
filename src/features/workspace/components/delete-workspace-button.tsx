"use client";

import {
    useEffect,
    useId,
    useRef,
    useState,
    useTransition,
    type KeyboardEvent,
} from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { deleteWorkspaceAction } from "@/features/workspace/actions/delete-workspace";

export interface DeleteWorkspaceButtonProps {
    workspaceId: string;
}

/**
 * Two steps, in place: the trigger, then a confirmation that asks again. The
 * confirmation spans the full row (`basis-full`), so render this inside a
 * wrapping flex row next to the action's description.
 *
 * Focus follows the swap: to Cancel (the harmless choice) when the question
 * appears, back to the trigger when it goes. Escape cancels.
 */
export function DeleteWorkspaceButton({
    workspaceId,
}: DeleteWorkspaceButtonProps) {
    const [confirming, setConfirming] = useState(false);
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);

    const triggerRef = useRef<HTMLButtonElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const wasConfirming = useRef(false);
    const questionId = useId();

    // `isPending`: the buttons are disabled while deleting, which drops focus;
    // if deleting fails it belongs back in the question.
    useEffect(() => {
        if (confirming && !isPending) {
            cancelRef.current?.focus();
        } else if (!confirming && wasConfirming.current) {
            triggerRef.current?.focus();
        }
        wasConfirming.current = confirming;
    }, [confirming, isPending]);

    const handleCancel = () => {
        setConfirming(false);
        setError(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !isPending) handleCancel();
    };

    const handleDelete = () => {
        setError(null);
        startTransition(async () => {
            const result = await deleteWorkspaceAction(workspaceId);
            if (result?.error) {
                setError(result.error);
            }
        });
    };

    if (!confirming) {
        return (
            <PaddockButton
                ref={triggerRef}
                variant="outline"
                voice="plain"
                size="sm"
                className="border-paddock-danger text-paddock-danger"
                onClick={() => setConfirming(true)}
            >
                Delete workspace
            </PaddockButton>
        );
    }

    return (
        <div
            role="group"
            aria-labelledby={questionId}
            onKeyDown={handleKeyDown}
            className="paddock-in flex basis-full flex-col gap-3.5 rounded-paddock bg-[color-mix(in_srgb,var(--color-paddock-danger)_9%,var(--color-paddock-paper))] px-5 py-4.5"
        >
            <p id={questionId} className="m-0 font-semibold">
                Are you sure? This action is permanent and will delete all
                documents, tasks, and data in this workspace.
            </p>
            {error ? (
                <p
                    role="alert"
                    className="m-0 text-sm font-semibold text-paddock-danger"
                >
                    {error}
                </p>
            ) : null}
            <div className="flex flex-wrap gap-2.5">
                <PaddockButton
                    variant="danger"
                    voice="plain"
                    size="sm"
                    onClick={handleDelete}
                    disabled={isPending}
                >
                    {isPending ? "Deleting..." : "Yes, delete permanently"}
                </PaddockButton>
                <PaddockButton
                    ref={cancelRef}
                    variant="outline"
                    voice="plain"
                    size="sm"
                    onClick={handleCancel}
                    disabled={isPending}
                >
                    Cancel
                </PaddockButton>
            </div>
        </div>
    );
}
