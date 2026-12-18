"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockSelect } from "@/components/paddock/paddock-field";
import {
    ANALYTICS_PRIORITIES,
    UNASSIGNED,
    analyticsHref,
    type AnalyticsPriority,
    type AnalyticsSearchParams,
} from "@/schemas/analytics";

import type { AssigneeOption } from "../types";

export interface AnalyticsFiltersProps {
    workspaceId: string;
    current: AnalyticsSearchParams;
    assigneeOptions: AssigneeOption[];
}

const PRIORITY_LABELS: Record<AnalyticsPriority, string> = {
    LOW: "Low",
    MEDIUM: "Medium",
    HIGH: "High",
    URGENT: "Urgent",
};

const ALL = "";

/**
 * Task filters for the analytics page (FR-18): one assignee (or unassigned
 * work) and one priority. They live in the URL the server reads, like the
 * date range, so a filtered view can be shared and reloads as it was. A plain
 * GET form, so it works before the page hydrates; afterwards a change
 * navigates at once.
 */
export function AnalyticsFilters({
    workspaceId,
    current,
    assigneeOptions,
}: AnalyticsFiltersProps) {
    const router = useRouter();
    const [, startTransition] = useTransition();
    // The selects show what was picked while the server renders it, and a
    // second change merges with the first instead of the stale URL.
    const [shown, setShown] = useOptimistic(current);
    const active = Boolean(shown.assignee || shown.priority);

    function apply(next: Partial<AnalyticsSearchParams>) {
        const merged = { ...shown, ...next };
        startTransition(() => {
            setShown(merged);
            router.push(
                analyticsHref(workspaceId, {
                    range: merged.range,
                    assignee: merged.assignee || undefined,
                    priority: merged.priority || undefined,
                }),
                { scroll: false },
            );
        });
    }

    return (
        <form
            method="get"
            action={`/${workspaceId}/analytics`}
            aria-label="Filter task metrics"
            data-testid="analytics-filters"
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                apply({
                    assignee: String(data.get("assignee") ?? "") || undefined,
                    priority:
                        (String(
                            data.get("priority") ?? "",
                        ) as AnalyticsPriority) || undefined,
                });
            }}
        >
            <input type="hidden" name="range" value={shown.range} />
            <PaddockSelect
                id="analytics-assignee"
                name="assignee"
                label="Assignee"
                value={shown.assignee ?? ALL}
                onChange={(event) =>
                    apply({ assignee: event.target.value || undefined })
                }
                wrapperClassName="min-w-[12rem] flex-1 sm:flex-none"
                className="h-11"
                options={[
                    { value: ALL, label: "Everyone" },
                    { value: UNASSIGNED, label: "Unassigned" },
                    ...assigneeOptions.map((option) => ({
                        value: option.memberId,
                        label: option.name,
                    })),
                    // An id from an old link (say, a removed member): name it
                    // rather than let the select read "Everyone" over no data.
                    ...(shown.assignee &&
                    shown.assignee !== UNASSIGNED &&
                    !assigneeOptions.some(
                        (option) => option.memberId === shown.assignee,
                    )
                        ? [{ value: shown.assignee, label: "Former member" }]
                        : []),
                ]}
            />
            <PaddockSelect
                id="analytics-priority"
                name="priority"
                label="Priority"
                value={shown.priority ?? ALL}
                onChange={(event) =>
                    apply({
                        priority:
                            (event.target.value as AnalyticsPriority) ||
                            undefined,
                    })
                }
                wrapperClassName="min-w-[10rem] flex-1 sm:flex-none"
                className="h-11"
                options={[
                    { value: ALL, label: "Any priority" },
                    ...ANALYTICS_PRIORITIES.map((priority) => ({
                        value: priority,
                        label: PRIORITY_LABELS[priority],
                    })),
                ]}
            />
            <noscript>
                <PaddockButton type="submit" variant="outline" size="sm">
                    Apply
                </PaddockButton>
            </noscript>
            {active ? (
                <PaddockButton
                    variant="outline"
                    size="sm"
                    onClick={() =>
                        apply({ assignee: undefined, priority: undefined })
                    }
                >
                    Clear filters
                </PaddockButton>
            ) : null}
        </form>
    );
}
