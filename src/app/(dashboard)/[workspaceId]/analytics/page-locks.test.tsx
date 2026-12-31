/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { getWorkspaceSubscription } from "@/features/billing/queries/get-workspace-subscription";
import { getWorkspaceAnalytics } from "@/features/dashboard/queries/get-workspace-analytics";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";

import AnalyticsPage from "./page";

jest.mock("@/features/workspace/lib/rbac", () => ({
    verifyWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace", () => ({
    getWorkspace: jest.fn(),
}));
jest.mock("@/features/billing/queries/get-workspace-subscription", () => ({
    getWorkspaceSubscription: jest.fn(),
}));
jest.mock("@/features/dashboard/queries/get-workspace-analytics", () => ({
    getWorkspaceAnalytics: jest.fn(),
}));
jest.mock("@/features/dashboard/components/analytics-filters", () => ({
    AnalyticsFilters: () => null,
}));
jest.mock("@/features/dashboard/components/chart-card", () => ({
    ChartCard: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("@/features/dashboard/components/chart-widgets", () => ({
    ActivityChart: () => null,
    CompletionGauge: () => null,
    ContributorBars: () => null,
    MemberGrowthChart: () => null,
    PriorityBars: () => null,
    StatusDonut: () => null,
}));

const LOCKS = [
    "analytics-range-lock",
    "chart-priority-locked",
    "chart-contributors-locked",
];

async function renderPastDueAs(role: "ADMIN" | "MEMBER" | "GUEST") {
    jest.mocked(verifyWorkspaceRole).mockResolvedValue(role);
    jest.mocked(getWorkspace).mockResolvedValue({ name: "Lab" } as never);
    jest.mocked(getWorkspaceSubscription).mockResolvedValue({
        plan: "ENTERPRISE",
        effectivePlan: "FREE",
        status: "PAST_DUE",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        hasStripeCustomer: true,
        hasStripeSubscription: true,
    });
    jest.mocked(getWorkspaceAnalytics).mockResolvedValue({
        totals: { tasks: 1, boardTasks: 1 },
        assigneeOptions: [],
        contributors: [],
    } as never);
    return render(
        await AnalyticsPage({
            params: Promise.resolve({ workspaceId: "w1" }),
            searchParams: Promise.resolve({}),
        }),
    );
}

describe("analytics locks while a payment is outstanding", () => {
    it("tells an admin which payment failed, on every lock", async () => {
        await renderPastDueAs("ADMIN");
        LOCKS.forEach((id) =>
            expect(screen.getByTestId(id)).toHaveTextContent(
                "The last Enterprise payment failed.",
            ),
        );
    });

    it.each(["MEMBER", "GUEST"] as const)(
        "does not tell a %s about the payment",
        async (role) => {
            const { container } = await renderPastDueAs(role);
            LOCKS.forEach((id) =>
                expect(screen.getByTestId(id)).toHaveTextContent(
                    "is locked right now — ask a workspace admin to check billing.",
                ),
            );
            expect(container).not.toHaveTextContent(/payment|paid/i);
        },
    );
});
