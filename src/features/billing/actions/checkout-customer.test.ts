import { Prisma } from "@prisma/client";

import { reportError } from "@/lib/report-error";
import { getStripeContext } from "@/lib/stripe";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { createCheckoutSessionAction } from "./create-checkout-session";

// Which Stripe customer a checkout is opened for.
jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/url", () => ({ getAppUrl: async () => "https://app.test" }));
jest.mock("@/lib/stripe", () => ({
    getStripeContext: jest.fn(),
    priceIdForPlan: () => "price_pro",
}));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: async () => "ADMIN",
}));

interface Row {
    plan: string;
    status: string;
    stripeCustomerId: string | null;
}
const free = (stripeCustomerId: string | null): Row => ({
    plan: "FREE",
    status: "ACTIVE",
    stripeCustomerId,
});

const createSession = jest.fn();
let known: string[];
let row: Row | null;

const missing = (param: string) =>
    Object.assign(new Error("No such object"), {
        code: "resource_missing",
        param,
    });
const list = async ({ customer }: { customer: string }) => {
    if (!known.includes(customer)) throw missing("customer");
    return { data: [] };
};

const start = () => createCheckoutSessionAction({ workspaceId: "w1" });
const OPENED = { success: true, data: { url: "https://pay.test" } };
const customers = () => createSession.mock.calls.map(([p]) => p.customer);

beforeEach(() => {
    resetDb();
    signInAs("u1");
    db.workspace.findUnique.mockResolvedValue({ id: "w1", name: "Team" });
    known = ["cus_old"];
    row = null;
    let made = 0;
    createSession.mockReset().mockResolvedValue({ url: "https://pay.test" });
    jest.mocked(getStripeContext).mockReturnValue({
        success: true,
        data: {
            stripe: {
                customers: {
                    create: async () => {
                        const id = `cus_${++made}`;
                        known.push(id);
                        return { id };
                    },
                },
                subscriptions: { list },
                checkout: { sessions: { list, create: createSession } },
            },
        },
    } as never);

    // As Postgres has it: one row, written by one statement at a time.
    db.subscription.findUnique.mockImplementation(async () => row);
    db.subscription.createMany.mockImplementation(
        async ({ data, skipDuplicates }) => {
            if (row && !skipDuplicates) throw new Error("P2002");
            row ??= free(data[0].stripeCustomerId);
        },
    );
    db.subscription.updateMany.mockImplementation(async ({ where, data }) => {
        if (
            row?.stripeCustomerId === where.stripeCustomerId &&
            (!where.plan || row?.plan === where.plan)
        ) {
            row = { ...(row as Row), ...data };
        }
    });
});

it.each<[string, Row | null]>([
    ["no billing row", null],
    ["a row without a customer", free(null)],
    ["a customer Stripe no longer has", free("cus_gone")],
])("two checkouts at once share one customer, from %s", async (_n, before) => {
    row = before;
    expect(await Promise.all([start(), start()])).toEqual([OPENED, OPENED]);
    expect(customers()).toEqual(["cus_1", "cus_1"]);
    expect(row?.stripeCustomerId).toBe("cus_1");
});

it("keeps a stored customer that Stripe has", async () => {
    row = free("cus_old");
    expect(await start()).toEqual(OPENED);
    expect(customers()).toEqual(["cus_old"]);
});

it("replaces a customer that was deleted at Stripe", async () => {
    // Its lists may still answer; opening a checkout is then what fails.
    row = free("cus_old");
    createSession.mockRejectedValueOnce(missing("customer"));
    expect(await start()).toEqual(OPENED);
    expect(row?.stripeCustomerId).toBe("cus_1");
});

it("keeps the customer when something else is missing", async () => {
    row = free("cus_old");
    createSession.mockRejectedValue(missing("line_items[0][price]"));
    expect(await start()).toMatchObject({ success: false });
    expect(row?.stripeCustomerId).toBe("cus_old");
    expect(reportError).toHaveBeenCalledTimes(1);
});

it("keeps the customer of a plan, here a paused one", async () => {
    row = { plan: "PRO", status: "CANCELED", stripeCustomerId: "cus_gone" };
    expect(await start()).toMatchObject({ success: false });
    expect(row.stripeCustomerId).toBe("cus_gone");
    expect(createSession).not.toHaveBeenCalled();
});

describe("a workspace deleted meanwhile", () => {
    afterEach(() => {
        expect(createSession).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });
    const NOT_FOUND = { success: false, error: "Workspace not found" };

    it("gets no checkout when its row cannot be created", async () => {
        db.subscription.createMany.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("no parent", {
                code: "P2003",
                clientVersion: "test",
            }),
        );
        expect(await start()).toEqual(NOT_FOUND);
    });

    it("gets no checkout when its row is gone", async () => {
        row = free(null);
        db.subscription.updateMany.mockImplementation(async () => {
            row = null;
        });
        expect(await start()).toEqual(NOT_FOUND);
    });

    it("gets no checkout for the customer it had", async () => {
        row = free("cus_old");
        db.workspace.findUnique
            .mockResolvedValueOnce({ id: "w1", name: "Team" })
            .mockResolvedValue(null);
        expect(await start()).toEqual(NOT_FOUND);
    });
});
