import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PAGE_CONTAINER } from "@/components/layout/layout-styles";
import { PageHeader } from "@/components/layout/page-header";
import { ContourBackground } from "@/components/paddock/contour-background";
import { DisplayHeading } from "@/components/paddock/display-heading";
import { NotchedCard } from "@/components/paddock/notched-card";
import { PaddockStatTile } from "@/components/paddock/paddock-stat-tile";
import { PlanBadge } from "@/features/billing/components/plan-badge";
import { PlanUpsell } from "@/features/billing/components/plan-upsell";
import {
    outstandingPayment,
    type OutstandingPayment,
} from "@/features/billing/lib/outstanding-payment";
import {
    cheapestPlanWithPerk,
    cheapestPlanWithRange,
    planAllowsRange,
    planHasPerk,
    type PlanPerk,
} from "@/features/billing/lib/plans";
import { getWorkspaceSubscription } from "@/features/billing/queries/get-workspace-subscription";
import { AnalyticsFilters } from "@/features/dashboard/components/analytics-filters";
import { AnalyticsRangeTabs } from "@/features/dashboard/components/analytics-range-tabs";
import { ChartCard } from "@/features/dashboard/components/chart-card";
import {
    ActivityChart,
    CompletionGauge,
    ContributorBars,
    MemberGrowthChart,
    PriorityBars,
    StatusDonut,
} from "@/features/dashboard/components/chart-widgets";
import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { cn } from "@/lib/cn";
import { RANGE_LABELS, analyticsSearchParamsSchema } from "@/schemas/analytics";

export const metadata: Metadata = { title: "Analytics" };

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface AnalyticsPageProps {
    params: Promise<{ workspaceId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AnalyticsPage({
    params,
    searchParams,
}: AnalyticsPageProps) {
    const [{ workspaceId }, rawSearchParams] = await Promise.all([
        params,
        searchParams,
    ]);

    const role = await verifyWorkspaceRole(workspaceId, [
        "ADMIN",
        "MEMBER",
        "GUEST",
    ]);

    const [workspace, subscription] = await Promise.all([
        getWorkspace(workspaceId),
        getWorkspaceSubscription(workspaceId),
    ]);

    if (!workspace || !subscription) {
        notFound();
    }

    const {
        range: requestedRange,
        assignee,
        priority,
    } = analyticsSearchParamsSchema.parse(rawSearchParams);
    const filters = { assignee, priority };
    const filtered = Boolean(assignee || priority);

    // Entitlement is resolved on the server: a hand-typed ?range=90d on the Free
    // plan falls back to the included window rather than serving paid history.
    const plan = subscription.effectivePlan;
    const canManageBilling = role === "ADMIN";
    const outstanding = outstandingPayment(subscription);
    const rangeLocked = !planAllowsRange(plan, requestedRange);
    // Paid reporting perks: a locked chart is not rendered, so its series
    // never reach the browser. The board itself still shows every task's
    // priority and assignee to members; the perk is the reporting view.
    const showPriorityMix = planHasPerk(plan, "priorityMix");
    const showLeaderboard = planHasPerk(plan, "contributorLeaderboard");
    const range = rangeLocked ? "7d" : requestedRange;

    const analytics = await getWorkspaceAnalytics(workspaceId, range, filters);
    if (!analytics) {
        notFound();
    }

    const { totals } = analytics;
    // Charts appear once the workspace has a task, document or message. An
    // empty board, or a filter that matches none, hides only the task charts,
    // never activity or member growth.
    const hasTasks = totals.boardTasks > 0;
    const hasActivity = hasTasks || totals.documents > 0 || totals.messages > 0;
    const hasMatches = totals.tasks > 0;
    const rangeLabel = RANGE_LABELS[range].toLowerCase();

    return (
        <main className="pb-24">
            <PageHeader
                eyebrow={`${workspace.name} — Analytics`}
                serif="Workspace"
                heavy="pulse"
                description="How much is moving through the board, and who is moving it."
                action={
                    <div className="flex flex-col items-start gap-3.5 sm:items-end">
                        <PlanBadge plan={plan} />
                        <AnalyticsRangeTabs
                            workspaceId={workspaceId}
                            activeRange={range}
                            plan={plan}
                            filters={filters}
                        />
                        {plan === "FREE" ? (
                            <PlanUpsell
                                subject="Longer history"
                                plan={cheapestPlanWithRange("30d")}
                                workspaceId={workspaceId}
                                canManageBilling={canManageBilling}
                                outstanding={outstanding}
                                className="max-w-[22rem] sm:text-right"
                                data-testid="analytics-range-lock"
                            />
                        ) : null}
                    </div>
                }
            />

            <div
                className={cn(
                    PAGE_CONTAINER,
                    "flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-6",
                )}
            >
                <AnalyticsFilters
                    workspaceId={workspaceId}
                    current={{ range, ...filters }}
                    assigneeOptions={analytics.assigneeOptions}
                />
                <p
                    className="m-0 max-w-[34ch] text-sm text-paddock-subtle sm:text-right"
                    data-testid="analytics-filter-note"
                >
                    {filtered
                        ? "Task numbers are filtered. Documents, messages and members never are."
                        : "Filter the task numbers by assignee or priority."}
                </p>
            </div>

            <section
                aria-label="Totals"
                data-testid="analytics-totals"
                className={cn(
                    PAGE_CONTAINER,
                    "grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-3.5 pb-12",
                )}
            >
                <div data-testid="stat-completion-rate">
                    <PaddockStatTile
                        label="Completion rate"
                        value={String(totals.completionRate)}
                        unit="%"
                        hint={`${totals.tasksDone} of ${totals.tasks} tasks done`}
                        className="h-full"
                    />
                </div>
                <div data-testid="stat-tasks-created">
                    <PaddockStatTile
                        label={`Tasks created · ${rangeLabel}`}
                        value={String(totals.tasksCreatedInRange)}
                        hint={
                            filtered
                                ? `${totals.tasks} of ${totals.boardTasks} on the board match the filters`
                                : `${totals.boardTasks} on the board in total`
                        }
                        className="h-full"
                    />
                </div>
                <div data-testid="stat-documents">
                    <PaddockStatTile
                        label="Documents"
                        value={String(totals.documents)}
                        hint="Collaborative documents"
                        className="h-full"
                    />
                </div>
                <div data-testid="stat-members">
                    <PaddockStatTile
                        label="Members"
                        value={String(totals.members)}
                        hint={`${totals.messages} chat messages sent`}
                        className="h-full"
                    />
                </div>
            </section>

            {hasTasks && !hasMatches ? (
                <div
                    className={`${PAGE_CONTAINER} pb-10`}
                    data-testid="analytics-no-matches"
                >
                    <NotchedCard bodyClassName="flex flex-col gap-3 px-7 pt-8">
                        <DisplayHeading
                            as="h2"
                            size="md"
                            serif="No tasks match"
                            heavy="these filters"
                        />
                        <p className="m-0 max-w-[56ch] text-paddock-subtle">
                            Pick another assignee or priority, or clear the
                            filters to see the whole board. Activity and member
                            growth below are never filtered.
                        </p>
                    </NotchedCard>
                </div>
            ) : null}

            {hasActivity ? (
                <section
                    aria-labelledby="analytics-charts-heading"
                    className="paddock-night relative overflow-hidden px-4 pt-16 pb-18 sm:px-6"
                >
                    <ContourBackground pattern="band" surface="night" />
                    <div className="relative mx-auto max-w-[74rem]">
                        <h2
                            id="analytics-charts-heading"
                            className="m-0 mb-8 leading-[0.86]"
                        >
                            <span className="paddock-serif block text-[clamp(2.5rem,6vw,3.75rem)] text-paddock-lime">
                                How the board
                            </span>{" "}
                            <span className="paddock-heavy block text-[clamp(2.125rem,5.4vw,3.375rem)]">
                                is moving
                            </span>
                        </h2>

                        <div className="flex flex-wrap gap-4">
                            {hasMatches ? (
                                <ChartCard
                                    title="Task completion rate"
                                    description="Share of the board that reached Completed"
                                    className="flex-[1_1_20rem]"
                                >
                                    <CompletionGauge
                                        completionRate={totals.completionRate}
                                        tasksDone={totals.tasksDone}
                                        tasksTotal={totals.tasks}
                                    />
                                </ChartCard>
                            ) : null}

                            <ChartCard
                                title="Workspace activity"
                                description={`Tasks, documents and messages · ${rangeLabel}`}
                                className="flex-[2_1_40rem]"
                            >
                                <ActivityChart points={analytics.activity} />
                            </ChartCard>

                            <ChartCard
                                title="Member growth"
                                description={`People on the workspace · ${rangeLabel}`}
                                className="flex-[2_1_40rem]"
                            >
                                <MemberGrowthChart
                                    points={analytics.memberGrowth}
                                />
                            </ChartCard>

                            {hasMatches ? (
                                <ChartCard
                                    title="Status distribution"
                                    description="Where work currently sits"
                                    className="flex-[1_1_20rem]"
                                >
                                    <StatusDonut
                                        slices={analytics.statusBreakdown}
                                    />
                                </ChartCard>
                            ) : null}

                            {hasMatches ? (
                                <ChartCard
                                    title="Priority mix"
                                    description="How the board is weighted"
                                    className="flex-[1_1_20rem]"
                                >
                                    {showPriorityMix ? (
                                        <PriorityBars
                                            slices={analytics.priorityBreakdown}
                                        />
                                    ) : (
                                        <LockedChart
                                            perk="priorityMix"
                                            workspaceId={workspaceId}
                                            canManageBilling={canManageBilling}
                                            outstanding={outstanding}
                                            testId="chart-priority-locked"
                                        />
                                    )}
                                </ChartCard>
                            ) : null}

                            {hasMatches ? (
                                <ChartCard
                                    title="Contributors"
                                    description="Completed vs open per assignee"
                                    className="flex-[1_1_20rem]"
                                >
                                    {!showLeaderboard ? (
                                        <LockedChart
                                            perk="contributorLeaderboard"
                                            workspaceId={workspaceId}
                                            canManageBilling={canManageBilling}
                                            outstanding={outstanding}
                                            testId="chart-contributors-locked"
                                        />
                                    ) : analytics.contributors.length > 0 ? (
                                        <ContributorBars
                                            contributors={
                                                analytics.contributors
                                            }
                                        />
                                    ) : (
                                        <p className="m-0 py-10 text-center text-sm text-paddock-night-subtle">
                                            {filtered
                                                ? "None of the matching tasks are assigned."
                                                : "No tasks are assigned yet."}
                                        </p>
                                    )}
                                </ChartCard>
                            ) : null}
                        </div>
                    </div>
                </section>
            ) : (
                <div className={PAGE_CONTAINER}>
                    <NotchedCard bodyClassName="flex flex-col gap-3 px-7 pt-8">
                        <DisplayHeading
                            as="h2"
                            size="md"
                            serif="Nothing to chart"
                            heavy="yet"
                        />
                        <p className="m-0 max-w-[56ch] text-paddock-subtle">
                            Create tasks, documents or messages in{" "}
                            {workspace.name} and the metrics will appear here.
                        </p>
                    </NotchedCard>
                </div>
            )}
        </main>
    );
}

interface LockedChartProps {
    perk: PlanPerk;
    workspaceId: string;
    canManageBilling: boolean;
    outstanding: OutstandingPayment | null;
    testId: string;
}

/** Stands in for a chart the workspace's plan does not include. */
function LockedChart({
    perk,
    workspaceId,
    canManageBilling,
    outstanding,
    testId,
}: LockedChartProps) {
    return (
        <PlanUpsell
            subject="This chart"
            plan={cheapestPlanWithPerk(perk)}
            workspaceId={workspaceId}
            canManageBilling={canManageBilling}
            outstanding={outstanding}
            surface="night"
            className="py-10 text-center"
            data-testid={testId}
        />
    );
}
