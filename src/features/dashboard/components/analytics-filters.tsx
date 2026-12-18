"use client";

import { useRouter } from "next/navigation";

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
    const active = Boolean(current.assignee || current.priority);

    function apply(next: Partial<AnalyticsSearchParams>) {
        const merged = { ...current, ...next };
        router.push(
            analyticsHref(workspaceId, {
                range: merged.range,
                assignee: merged.assignee || undefined,
                priority: merged.priority || undefined,
            }),
            { scroll: false },
        );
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
            <input type="hidden" name="range" value={current.range} />
            <PaddockSelect
                id="analytics-assignee"
                name="assignee"
                label="Assignee"
                value={current.assignee ?? ALL}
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
                ]}
            />
            <PaddockSelect
                id="analytics-priority"
                name="priority"
                label="Priority"
                value={current.priority ?? ALL}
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
                <button type="submit">Apply</button>
            </noscript>
            {active ? (
                <button
                    type="button"
                    onClick={() =>
                        apply({ assignee: undefined, priority: undefined })
                    }
                    className="paddock-press h-11 cursor-pointer rounded-full border-[1.5px] border-paddock-ink bg-transparent px-4.5 text-sm font-semibold text-paddock-ink"
                >
                    Clear filters
                </button>
            ) : null}
        </form>
    );
}
