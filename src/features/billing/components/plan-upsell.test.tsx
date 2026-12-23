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

    it.each([
        [
            "renewal" as const,
            "The last Pro payment failed. This chart is locked until it is paid — ",
            "pay in billing settings",
        ],
        [
            "first" as const,
            "The first Pro payment is not finished. This chart unlocks once it goes through — ",
            "finish it in billing settings",
        ],
    ])(
        "asks an admin for the outstanding %s payment, and tells nobody else of it",
        (kind, sentence, adminAction) => {
            const upsell = (canManageBilling: boolean) => (
                <PlanUpsell
                    subject="This chart"
                    plan="PRO"
                    workspaceId="ws1"
                    canManageBilling={canManageBilling}
                    outstanding={{ plan: "PRO", kind }}
                />
            );
            const { container, rerender } = render(upsell(true));
            expect(container).toHaveTextContent(`${sentence}${adminAction}.`);
            expect(
                screen.getByRole("link", { name: adminAction }),
            ).toHaveAttribute("href", "/ws1/settings/billing");

            rerender(upsell(false));
            expect(container.textContent).toBe(
                "This chart is locked right now — ask a workspace admin to check billing.",
            );
            expect(screen.queryByRole("link")).toBeNull();
        },
    );

    it("names the plan that is owed, not the one that unlocks the feature", () => {
        const { container } = render(
            <PlanUpsell
                subject="This chart"
                plan="PRO"
                workspaceId="ws1"
                canManageBilling
                outstanding={{ plan: "ENTERPRISE", kind: "renewal" }}
            />,
        );
        expect(container).toHaveTextContent(
            "The last Enterprise payment failed.",
        );
        expect(container).not.toHaveTextContent("Pro");
    });
});
