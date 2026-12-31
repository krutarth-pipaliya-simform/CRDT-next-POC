import { z } from "zod";

export const analyticsRangeSchema = z.enum(["7d", "30d", "90d", "365d"]);
export type AnalyticsRangeValue = z.infer<typeof analyticsRangeSchema>;

/** The task priorities, as in prisma/schema.prisma (`TaskPriority`). */
export const ANALYTICS_PRIORITIES = [
    "LOW",
    "MEDIUM",
    "HIGH",
    "URGENT",
] as const;
export type AnalyticsPriority = (typeof ANALYTICS_PRIORITIES)[number];

/** `assignee` value for tasks nobody is assigned to. */
export const UNASSIGNED = "none";

/**
 * Search params for the workspace analytics page. Unknown values fall back:
 * the range to 7d, a filter to none (FR-18). `assignee` is a workspace
 * member id or `UNASSIGNED`; the query only ever matches it inside the
 * workspace, so a foreign id simply matches nothing.
 */
export const analyticsSearchParamsSchema = z.object({
    range: analyticsRangeSchema.catch("7d").default("7d"),
    assignee: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,64}$/)
        .optional()
        .catch(undefined),
    priority: z.enum(ANALYTICS_PRIORITIES).optional().catch(undefined),
});

export type AnalyticsSearchParams = z.infer<typeof analyticsSearchParamsSchema>;

/** The task filters the analytics query applies (FR-18). */
export type AnalyticsFilters = Pick<
    AnalyticsSearchParams,
    "assignee" | "priority"
>;

/**
 * The analytics URL for a range and filters. Filters that are not set are
 * left out, so the plain range link stays `?range=7d`.
 */
export function analyticsHref(
    workspaceId: string,
    { range, assignee, priority }: AnalyticsSearchParams,
): string {
    const params = new URLSearchParams({ range });
    if (assignee) params.set("assignee", assignee);
    if (priority) params.set("priority", priority);
    return `/${workspaceId}/analytics?${params.toString()}`;
}

export const RANGE_DAYS: Record<AnalyticsRangeValue, number> = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
    "365d": 365,
};

export const RANGE_LABELS: Record<AnalyticsRangeValue, string> = {
    "7d": "Last 7 days",
    "30d": "Last 30 days",
    "90d": "Last 90 days",
    "365d": "Last 12 months",
};
