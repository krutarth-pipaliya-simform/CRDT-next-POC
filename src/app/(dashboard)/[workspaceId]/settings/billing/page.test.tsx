import { getBillingHistory } from "@/features/billing/queries/get-billing-history";
import { getWorkspaceSubscription } from "@/features/billing/queries/get-workspace-subscription";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";

import BillingSettingsPage from "./page";

jest.mock("@/features/workspace/lib/rbac", () => ({
    verifyWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace", () => ({
    getWorkspace: jest.fn(),
}));
jest.mock("@/features/billing/queries/get-billing-history", () => ({
    getBillingHistory: jest.fn(),
}));
jest.mock("@/features/billing/queries/get-workspace-subscription", () => ({
    getWorkspaceSubscription: jest.fn(),
}));
jest.mock("@/features/billing/components/billing-panel", () => ({
    BillingPanel: () => null,
}));
jest.mock("@/features/billing/components/billing-history", () => ({
    BillingHistory: () => null,
}));
jest.mock("@/lib/stripe", () => ({
    isStripeConfigured: () => false,
    isEnterpriseConfigured: () => false,
}));

it("refuses anyone but an admin before it reads the subscription", async () => {
    jest.mocked(verifyWorkspaceRole).mockRejectedValue(new Error("refused"));

    await expect(
        BillingSettingsPage({
            params: Promise.resolve({ workspaceId: "w1" }),
            searchParams: Promise.resolve({}),
        }),
    ).rejects.toThrow("refused");

    expect(verifyWorkspaceRole).toHaveBeenCalledWith("w1", ["ADMIN"]);
    expect(getWorkspaceSubscription).not.toHaveBeenCalled();
    expect(getBillingHistory).not.toHaveBeenCalled();
});
