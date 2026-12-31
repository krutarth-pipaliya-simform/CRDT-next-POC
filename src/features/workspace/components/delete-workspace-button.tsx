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
import { settleAction } from "@/features/pwa/lib/action-failure";
import {
    deleteWorkspaceAction,
    type DeleteWorkspaceResult,
} from "@/features/workspace/actions/delete-workspace";

export interface DeleteWorkspaceButtonProps {
    workspaceId: string;
    /** Name of the paid plan that deleting ends, if there is one. */
    paidPlanName?: string | null;
}

/**
 * Two steps, in place: the trigger, then a confirmation that asks again. The
 * confirmation spans the full row (`basis-full`), so render this inside a
 * wrapping flex row next to the action's description.
 *
 * Focus follows the swap: to Cancel (the harmless choice) when the question
 * appears, back to the trigger when it goes. Escape cancels.
 *
 * If Stripe has no record of the paid plan, the server refuses until the admin
 * confirms that too, with a button that says so.
 */
export function DeleteWorkspaceButton({
    workspaceId,
    paidPlanName,
}: DeleteWorkspaceButtonProps) {
    const [confirming, setConfirming] = useState(false);
    const [isPending, startTransition] = useTransition();
    const [failure, setFailure] = useState<DeleteWorkspaceResult | null>(null);
    const planUnknown = failure?.planUnknown === true;

    const triggerRef = useRef<HTMLButtonElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const wasConfirming = useRef(false);
    const questionId = useId();
    const planNoteId = useId();

    // `isPending`: the focus stays on the pressed button while deleting; if
    // that fails it goes back to the harmless choice.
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
        setFailure(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !isPending) handleCancel();
    };

    const handleDelete = () => {
        startTransition(async () => {
            const result = await settleAction(
                deleteWorkspaceAction(workspaceId, planUnknown),
                {
                    name: "[workspace] delete",
                    outcome: "nothing was deleted",
                    // The server cancels the plan first, which can take a
                    // while, and may stop between that and the deletion.
                    check: `Wait a minute, then reload the page. If the workspace no longer opens, it was deleted.${
                        paidPlanName
                            ? ` If it is still there, look at its plan in Billing: the ${paidPlanName} plan may already have ended.`
                            : ""
                    }`,
                },
            );
            setFailure(result?.error ? result : null);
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

    // Not promised for a plan that could not be found.
    const planEnds = paidPlanName && !planUnknown;

    return (
        <div
            role="group"
            aria-labelledby={questionId}
            aria-describedby={planEnds ? planNoteId : undefined}
            onKeyDown={handleKeyDown}
            className="paddock-in flex basis-full flex-col gap-3.5 rounded-paddock bg-[color-mix(in_srgb,var(--color-paddock-danger)_9%,var(--color-paddock-paper))] px-5 py-4.5"
        >
            <p id={questionId} className="m-0 font-semibold">
                Are you sure? This action is permanent and will delete all
                documents, tasks, and data in this workspace.
            </p>
            {planEnds ? (
                <p id={planNoteId} className="m-0 text-sm">
                    The {paidPlanName} plan ends at once. You will not be
                    charged again, and the time left on it is not refunded.
                </p>
            ) : null}
            {failure && !isPending ? (
                <p
                    role="alert"
                    className="m-0 text-sm font-semibold text-paddock-danger"
                >
                    {failure.error}
                </p>
            ) : null}
            <div className="flex flex-wrap gap-2.5">
                <PaddockButton
                    variant="danger"
                    voice="plain"
                    size="sm"
                    onClick={handleDelete}
                    pending={isPending}
                >
                    {isPending
                        ? "Deleting..."
                        : planUnknown
                          ? "Delete anyway"
                          : "Yes, delete permanently"}
                </PaddockButton>
                <PaddockButton
                    ref={cancelRef}
                    variant="outline"
                    voice="plain"
                    size="sm"
                    onClick={handleCancel}
                    pending={isPending}
                >
                    Cancel
                </PaddockButton>
            </div>
        </div>
    );
}
