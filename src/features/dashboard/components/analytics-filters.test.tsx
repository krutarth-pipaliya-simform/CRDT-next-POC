/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AnalyticsFilters } from "@/features/dashboard/components/analytics-filters";
import { analyticsHref, type AnalyticsSearchParams } from "@/schemas/analytics";

const router = { push: jest.fn() };
jest.mock("next/navigation", () => ({ useRouter: () => router }));

const show = (current: AnalyticsSearchParams) =>
    render(
        <AnalyticsFilters
            workspaceId="w1"
            current={current}
            assigneeOptions={[{ memberId: "m1", name: "Ada" }]}
        />,
    );
const assignee = () => screen.getByLabelText("Assignee");
const goesTo = (params: AnalyticsSearchParams) =>
    expect(router.push).toHaveBeenLastCalledWith(analyticsHref("w1", params), {
        scroll: false,
    });

it("changes one filter and keeps the rest of the address", async () => {
    show({ range: "7d", priority: "HIGH" });
    await userEvent.selectOptions(assignee(), "Ada");
    goesTo({ range: "7d", priority: "HIGH", assignee: "m1" });
    await userEvent.selectOptions(
        screen.getByLabelText("Priority"),
        "Any priority",
    );
    goesTo({ range: "7d" });
});

it("clears the filters, but not the range", async () => {
    show({ range: "7d", assignee: "m1" });
    await userEvent.click(
        screen.getByRole("button", { name: "Clear filters" }),
    );
    goesTo({ range: "7d" });
});

it("still names the choice when that member has left", () => {
    show({ range: "7d", assignee: "gone" });
    expect(assignee()).toHaveDisplayValue("Former member");
});

it("has nothing to clear without a filter", () => {
    show({ range: "7d" });
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(screen.queryByText("Former member")).toBeNull();
});
