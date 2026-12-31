/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import AnalyticsPage from "@/app/(dashboard)/[workspaceId]/analytics/page";
import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";

jest.mock("@/components/layout/page-header", () => ({
    PageHeader: () => null,
}));
jest.mock("@/features/workspace/lib/rbac", () => ({
    verifyWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace", () => ({
    getWorkspace: jest.fn().mockResolvedValue({ name: "Acme" }),
}));
jest.mock("@/features/billing/queries/get-workspace-subscription", () => ({
    getWorkspaceSubscription: jest
        .fn()
        .mockResolvedValue({ effectivePlan: "PRO" }),
}));
jest.mock("@/features/dashboard/queries/get-workspace-analytics", () => ({
    getWorkspaceAnalytics: jest.fn(),
}));
jest.mock("@/features/dashboard/components/analytics-filters", () => ({
    AnalyticsFilters: () => null,
}));
jest.mock("@/features/dashboard/components/chart-widgets", () => {
    const names = [
        "ActivityChart",
        "CompletionGauge",
        "ContributorBars",
        "MemberGrowthChart",
        "PriorityBars",
        "StatusDonut",
    ];
    return Object.fromEntries(
        names.map((name) => [name, () => <div data-testid={name} />]),
    );
});

async function renderPage(
    totals: Record<string, number>,
    searchParams: Record<string, string> = {},
) {
    jest.mocked(getWorkspaceAnalytics).mockResolvedValue({
        range: "7d",
        assigneeOptions: [],
        totals: {
            tasks: 0,
            boardTasks: 0,
            tasksDone: 0,
            completionRate: 0,
            tasksCreatedInRange: 0,
            documents: 0,
            messages: 0,
            members: 1,
            ...totals,
        },
        activity: [],
        memberGrowth: [],
        statusBreakdown: [],
        priorityBreakdown: [],
        contributors: [],
    });
    render(
        await AnalyticsPage({
            params: Promise.resolve({ workspaceId: "w1" }),
            searchParams: Promise.resolve(searchParams),
        }),
    );
}

describe("AnalyticsPage", () => {
    it.each(["documents", "messages"])(
        "charts a workspace that only has %s",
        async (kind) => {
            await renderPage({ [kind]: 3 });
            expect(screen.getByTestId("ActivityChart")).toBeInTheDocument();
            expect(screen.getByTestId("MemberGrowthChart")).toBeInTheDocument();
            expect(screen.queryByTestId("StatusDonut")).toBeNull();
            expect(screen.queryByTestId("analytics-no-matches")).toBeNull();
            expect(screen.queryByText(/Nothing to chart/)).toBeNull();
        },
    );

    it("says there is nothing to chart in an empty workspace", async () => {
        await renderPage({});
        expect(screen.getByText(/Nothing to chart/)).toBeInTheDocument();
        expect(screen.queryByTestId("ActivityChart")).toBeNull();
    });

    it("keeps the board total apart from the filtered count", async () => {
        await renderPage({ tasks: 1, boardTasks: 10 }, { priority: "HIGH" });
        expect(screen.getByTestId("stat-tasks-created")).toHaveTextContent(
            "1 of 10 on the board match the filters",
        );
    });

    it("states the board total when nothing is filtered", async () => {
        await renderPage({ tasks: 10, boardTasks: 10 });
        expect(screen.getByTestId("stat-tasks-created")).toHaveTextContent(
            "10 on the board in total",
        );
    });
});
