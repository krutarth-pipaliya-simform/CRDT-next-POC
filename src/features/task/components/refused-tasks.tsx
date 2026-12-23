"use client";

import { useOutboxTasks } from "@/features/pwa/hooks/use-outbox-tasks";

import { UnsentTaskCard } from "./unsent-task-card";

export interface RefusedTasksProps {
    userId: string;
}

/**
 * Tasks written offline that the server refused, from every workspace. They
 * are on their boards too, but the usual reason for a refusal is having lost
 * the workspace, and then the board cannot be opened any more.
 */
export function RefusedTasks({ userId }: RefusedTasksProps) {
    const refused = useOutboxTasks(userId).filter(
        (entry) => entry.status === "rejected",
    );
    if (refused.length === 0) return null;

    return (
        <section aria-labelledby="refused-tasks-heading" className="mb-8">
            <h2
                id="refused-tasks-heading"
                className="paddock-heavy m-0 mb-3.5 text-[1.375rem] leading-none"
            >
                Tasks that were not created
            </h2>
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
                {refused.map((entry) => (
                    <UnsentTaskCard key={entry.key} entry={entry} />
                ))}
            </div>
        </section>
    );
}
