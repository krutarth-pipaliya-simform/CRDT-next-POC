/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { PlanUpsell } from "@/features/billing/components/plan-upsell";

describe("PlanUpsell", () => {
    it("links an admin to the billing settings", () => {
        render(
            <PlanUpsell
                subject="Longer history"
                plan="PRO"
                workspaceId="ws1"
                canManageBilling
            />,
        );
        expect(
            screen.getByRole("link", { name: "upgrade this workspace" }),
        ).toHaveAttribute("href", "/ws1/settings/billing");
    });

    it("tells anyone else to ask an admin, without a link they cannot open", () => {
        const { container } = render(
            <PlanUpsell
                subject="Longer history"
                plan="PRO"
                workspaceId="ws1"
                canManageBilling={false}
            />,
        );
        expect(container).toHaveTextContent(
            "Longer history is part of Pro — ask a workspace admin to upgrade.",
        );
        expect(screen.queryByRole("link")).toBeNull();
    });
});
