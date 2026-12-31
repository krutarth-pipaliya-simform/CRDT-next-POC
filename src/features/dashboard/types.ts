import type { TaskPriority, TaskStatus } from "@prisma/client";

import type { AnalyticsRangeValue } from "@/schemas/analytics";

export interface AnalyticsTotals {
    /** Tasks matching the filters (all tasks when none are set). */
    tasks: number;
    /** Every task on the board, ignoring filters: "is there anything to chart". */
    boardTasks: number;
    tasksDone: number;
    /** Share of all tasks in the DONE column, 0-100, rounded to one decimal. */
    completionRate: number;
    tasksCreatedInRange: number;
    documents: number;
    messages: number;
    members: number;
}

export interface ActivityPoint {
    /** ISO date (UTC) the bucket covers, e.g. "2026-09-14". */
    date: string;
    /** Short axis label, e.g. "Sep 14". */
    label: string;
    tasksCreated: number;
    tasksCompleted: number;
    documents: number;
    messages: number;
}

export interface MemberGrowthPoint {
    /** ISO date (UTC) the bucket covers. */
    date: string;
    label: string;
    /** Members who joined that day. */
    joined: number;
    /** Members on the workspace at the end of that day. */
    total: number;
}

export interface StatusSlice {
    status: TaskStatus;
    label: string;
    count: number;
}

export interface PrioritySlice {
    priority: TaskPriority;
    label: string;
    count: number;
}

export interface ContributorStat {
    memberId: string;
    name: string;
    assigned: number;
    completed: number;
}

/** A choice in the analytics assignee filter. */
export interface AssigneeOption {
    memberId: string;
    name: string;
}

export interface WorkspaceAnalytics {
    range: AnalyticsRangeValue;
    /** Everyone on the workspace, for the assignee filter. */
    assigneeOptions: AssigneeOption[];
    totals: AnalyticsTotals;
    activity: ActivityPoint[];
    memberGrowth: MemberGrowthPoint[];
    statusBreakdown: StatusSlice[];
    priorityBreakdown: PrioritySlice[];
    contributors: ContributorStat[];
}
