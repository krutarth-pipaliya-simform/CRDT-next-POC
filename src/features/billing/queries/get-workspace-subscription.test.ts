import { getWorkspaceSubscription } from "@/features/billing/queries/get-workspace-subscription";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));

beforeEach(() => {
    resetDb();
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
});

it("tells someone outside the workspace nothing", async () => {
    jest.mocked(getWorkspaceRole).mockResolvedValue(null);
    expect(await getWorkspaceSubscription("w1")).toBeNull();
    expect(db.subscription.findUnique).not.toHaveBeenCalled();
});

it("reads a workspace that never paid as Free", async () => {
    db.subscription.findUnique.mockResolvedValue(null);
    expect(await getWorkspaceSubscription("w1")).toMatchObject({
        plan: "FREE",
        effectivePlan: "FREE",
        hasStripeCustomer: false,
    });
});

it("withholds an unpaid plan, and never returns Stripe's ids", async () => {
    db.subscription.findUnique.mockResolvedValue({
        plan: "PRO",
        status: "PAST_DUE",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        stripeCustomerId: "cus_1",
        stripeSubscriptionId: "sub_1",
    });
    const subscription = await getWorkspaceSubscription("w1");
    expect(subscription).toEqual({
        plan: "PRO",
        effectivePlan: "FREE",
        status: "PAST_DUE",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        hasStripeCustomer: true,
        hasStripeSubscription: true,
    });
});
