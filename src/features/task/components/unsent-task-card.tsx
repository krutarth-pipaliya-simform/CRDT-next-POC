"use client";

import { CloudUpload, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { discardOutboxTask, retryRefusedTask } from "@/features/pwa/lib/outbox";
import { requestReplay } from "@/features/pwa/lib/worker-client";
import type { OutboxEntry } from "@/features/pwa/types";
import { cn } from "@/lib/cn";

export interface UnsentTaskCardProps {
    entry: OutboxEntry;
}

const textButton =
    "-my-2 cursor-pointer border-0 bg-transparent px-1 py-2 font-semibold text-paddock-ink underline underline-offset-4";

/**
 * A task written offline. Dashed, and it cannot be dragged or opened: until
 * the server has it there is nothing to move or edit. A refused one shows
 * why, with all of its text, since this is the only copy.
 */
export function UnsentTaskCard({ entry }: UnsentTaskCardProps) {
    const { title, description } = entry.task;
    const refused = entry.status === "rejected";
    const Icon = refused ? TriangleAlert : CloudUpload;

    async function handleDiscard() {
        try {
            await discardOutboxTask(entry.key);
        } catch {
            toast.error("The task could not be discarded. Try again.");
        }
    }

    async function handleRetry() {
        try {
            await retryRefusedTask(entry.key);
            await requestReplay(entry.userId);
        } catch {
            toast.error("The task could not be sent again. Try again.");
        }
    }

    return (
        <article
            aria-label={
                refused
                    ? `Not created: ${title}`
                    : `Waiting to be created: ${title}`
            }
            data-testid="unsent-task-card"
            className={cn(
                "flex flex-col gap-1.5 rounded-[10px] border-[1.5px] border-dashed bg-paddock-sheet px-4 py-3.5",
                refused ? "border-paddock-danger" : "border-paddock-subtle",
            )}
        >
            <h3
                className={cn(
                    "m-0 text-[0.96875rem] leading-[1.35] font-bold wrap-anywhere",
                    !refused && "line-clamp-2",
                )}
            >
                {title}
            </h3>
            {description ? (
                <p
                    className={cn(
                        "m-0 text-[0.84375rem] leading-[1.45] text-paddock-subtle",
                        refused
                            ? "wrap-anywhere whitespace-pre-wrap"
                            : "line-clamp-2",
                    )}
                >
                    {description}
                </p>
            ) : null}
            <p
                className={cn(
                    "m-0 mt-1.5 flex items-start gap-1.5 text-[0.78125rem] font-semibold",
                    refused ? "text-paddock-danger" : "text-paddock-subtle",
                )}
            >
                <Icon
                    aria-hidden="true"
                    className="mt-px size-3.5 shrink-0"
                    strokeWidth={2.2}
                />
                {refused
                    ? `Not created. ${entry.error ?? "The server refused it."}`
                    : "Waiting for a connection"}
            </p>
            <div className="flex gap-3 text-[0.78125rem]">
                {refused ? (
                    <button
                        type="button"
                        onClick={handleRetry}
                        aria-label={`Retry ${title}`}
                        className={textButton}
                    >
                        Retry
                    </button>
                ) : null}
                <button
                    type="button"
                    onClick={handleDiscard}
                    aria-label={`Discard ${title}`}
                    className={textButton}
                >
                    Discard
                </button>
            </div>
        </article>
    );
}
