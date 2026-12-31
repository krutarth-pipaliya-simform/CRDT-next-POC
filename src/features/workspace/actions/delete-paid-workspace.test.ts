import { Prisma } from "@prisma/client";
import type StripeSdk from "stripe";

import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { reportError } from "@/lib/report-error";
import { getStripeContext } from "@/lib/stripe";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { deleteWorkspaceAction } from "./delete-workspace";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/stripe", () => ({ getStripeContext: jest.fn() }));
jest.mock("@/lib/upload-storage", () => ({ deleteUploadFolder: jest.fn() }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
    redirect: jest.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
    }),
}));

// Another copy of the SDK than the action imports: Next gives routes and actions
// their own, and whichever runs first makes the client both use.
let Stripe!: typeof StripeSdk;
jest.isolateModules(() => {
    Stripe = jest.requireActual<typeof StripeSdk>("stripe");
});
const { StripeConnectionError, StripeInvalidRequestError, StripeAPIError } =
    Stripe.errors;
const missing = () =>
    new StripeInvalidRequestError({
        type: "invalid_request_error",
        code: "resource_missing",
        message: "No such object",
        statusCode: 404,
    });
const refused = () =>
    new StripeInvalidRequestError({
        type: "invalid_request_error",
        message: "no",
        statusCode: 400,
    });
const offline = () =>
    new StripeConnectionError({ type: "api_error", message: "offline" });

interface Item {
    id: string;
    status: string;
    customer: string;
    metadata: Record<string, string>;
}
const sub = (id: string, overrides: Partial<Item> = {}): Item => ({
    id,
    status: "active",
    customer: "cus_1",
    metadata: { workspaceId: "w1" },
    ...overrides,
});
const openCheckout = (id: string, overrides: Partial<Item> = {}) =>
    sub(id, { status: "open", ...overrides });

/** What Stripe holds, over the whole account, and what was done, in order. */
let subscriptions: Item[];
let checkouts: Item[];
let knownCustomers: string[];
let steps: string[];

/** Filters as Stripe does: without a customer, the whole account. */
async function* listed(
    items: Item[],
    { customer, status }: { customer?: string; status?: string },
) {
    if (customer && !knownCustomers.includes(customer)) throw missing();
    for (const item of [...items]) {
        if (customer && item.customer !== customer) continue;
        const wanted = status
            ? status === "all" || item.status === status
            : item.status !== "canceled";
        if (wanted) yield { ...item };
    }
}
const get = (items: Item[], id: string) => {
    const found = items.find((item) => item.id === id);
    if (!found) throw missing();
    return found;
};

const listCheckouts = jest.fn();
const retrieveCheckout = jest.fn();
const expire = jest.fn();
const listSubscriptions = jest.fn();
const retrieve = jest.fn();
const cancel = jest.fn();
const calls = {
    listCheckouts,
    retrieveCheckout,
    expire,
    listSubscriptions,
    retrieve,
    cancel,
};

function stored(row: object | null) {
    db.subscription.findUnique.mockResolvedValue(
        row && {
            plan: "PRO",
            status: "ACTIVE",
            stripeCustomerId: "cus_1",
            stripeSubscriptionId: "sub_1",
            ...row,
        },
    );
}

const run = () => deleteWorkspaceAction("w1");
const expectDeleted = () =>
    expect(run()).rejects.toThrow("REDIRECT:/dashboard");
const cancelled = () => cancel.mock.calls.map(([id]) => id);

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("ADMIN");
    db.workspaceMember.findFirst.mockResolvedValue({ id: "m1" });
    db.workspace.findUnique.mockResolvedValue({ id: "w1" });
    jest.mocked(getStripeContext).mockReturnValue({
        success: true,
        data: {
            stripe: {
                checkout: {
                    sessions: {
                        list: listCheckouts,
                        retrieve: retrieveCheckout,
                        expire,
                    },
                },
                subscriptions: { list: listSubscriptions, retrieve, cancel },
            },
        },
    } as never);

    steps = [];
    knownCustomers = ["cus_1", "cus_other"];
    subscriptions = [
        sub("sub_1"),
        sub("sub_stranger", {
            customer: "cus_other",
            metadata: { workspaceId: "w2" },
        }),
    ];
    checkouts = [
        openCheckout("cs_stranger", { customer: "cus_other", metadata: {} }),
    ];
    for (const call of Object.values(calls)) call.mockReset();
    listCheckouts.mockImplementation((params) => listed(checkouts, params));
    listSubscriptions.mockImplementation((params) => {
        steps.push("list");
        return listed(subscriptions, params);
    });
    retrieve.mockImplementation(async (id) => get(subscriptions, id));
    retrieveCheckout.mockImplementation(async (id) => get(checkouts, id));
    expire.mockImplementation(async (id) => {
        steps.push(`expire ${id}`);
        get(checkouts, id).status = "expired";
    });
    cancel.mockImplementation(async (id) => {
        steps.push(`cancel ${id}`);
        const found = get(subscriptions, id);
        if (found.status === "canceled") throw missing();
        found.status = "canceled";
    });
    db.workspace.delete.mockImplementation(async () => {
        steps.push("delete");
    });
    stored({});
});

it("cancels the plan at once, without credit, before deleting", async () => {
    await expectDeleted();
    expect(cancel).toHaveBeenCalledWith(
        "sub_1",
        { prorate: false, invoice_now: false },
        expect.anything(),
    );
    expect(steps).toEqual(["list", "cancel sub_1", "delete", "list"]);
    expect(reportError).not.toHaveBeenCalled();
});

it("asks only for its own customer, and waits ten seconds at most", async () => {
    checkouts.push(openCheckout("cs_1"));
    await expectDeleted();
    const quick = { timeout: 10_000, maxNetworkRetries: 1 };
    expect(listCheckouts.mock.calls).toEqual(
        Array(2).fill([
            { customer: "cus_1", status: "open", limit: 100 },
            quick,
        ]),
    );
    expect(listSubscriptions.mock.calls).toEqual(
        Array(2).fill([
            { customer: "cus_1", status: "all", limit: 100 },
            quick,
        ]),
    );
    for (const [, , options] of [...expire.mock.calls, ...cancel.mock.calls]) {
        expect(options).toEqual(quick);
    }
});

it("skips what belongs to another customer, whatever Stripe returns", async () => {
    subscriptions.push(
        sub("sub_unmarked", { customer: "cus_other", metadata: {} }),
    );
    listSubscriptions.mockImplementation(() =>
        listed(subscriptions, { status: "all" }),
    );
    listCheckouts.mockImplementation(() => listed(checkouts, {}));
    await expectDeleted();
    expect(cancelled()).toEqual(["sub_1"]);
    expect(expire).not.toHaveBeenCalled();
});

it("skips and reports another workspace's subscription", async () => {
    subscriptions.push(
        sub("sub_theirs", { metadata: { workspaceId: "w2" } }),
        sub("sub_unmarked", { metadata: {} }),
    );
    checkouts.push(
        openCheckout("cs_theirs", { metadata: { workspaceId: "w2" } }),
    );
    await expectDeleted();
    expect(cancelled()).toEqual(["sub_1", "sub_unmarked"]);
    expect(expire).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledWith(
        expect.stringContaining("another workspace's subscription"),
        expect.objectContaining({
            message: expect.stringContaining("sub_theirs"),
        }),
        expect.anything(),
    );
});

it("closes an open checkout before looking for subscriptions", async () => {
    stored({ plan: "FREE", stripeSubscriptionId: null });
    subscriptions = [];
    checkouts.push(openCheckout("cs_1"));
    await expectDeleted();
    expect(steps).toEqual(["expire cs_1", "list", "delete", "list"]);
});

it.each([
    ["complete", true],
    ["open", false],
])(
    "when a checkout cannot be closed and is %s, deletes: %s",
    async (status, deletes) => {
        checkouts.push(openCheckout("cs_1"));
        expire.mockImplementation(async (id) => {
            get(checkouts, id).status = status;
            throw refused();
        });
        if (deletes) {
            await expectDeleted();
        } else {
            expect(await run()).toHaveProperty("error");
            expect(db.workspace.delete).not.toHaveBeenCalled();
        }
    },
);

it("cancels every subscription that has not ended", async () => {
    subscriptions = [
        sub("sub_1", { status: "past_due" }),
        sub("sub_twice"),
        sub("sub_paused", { status: "paused" }),
        sub("sub_new", { status: "a_status_of_the_future" }),
        sub("sub_old", { status: "canceled" }),
        sub("sub_expired", { status: "incomplete_expired" }),
    ];
    await expectDeleted();
    expect(cancelled()).toEqual([
        "sub_1",
        "sub_twice",
        "sub_paused",
        "sub_new",
    ]);
});

it.each([
    ["is under another customer", { stripeCustomerId: "cus_other" }],
    ["has no customer stored", { stripeCustomerId: null }],
])("cancels the stored subscription when it %s", async (_name, row) => {
    stored(row);
    subscriptions = [sub("sub_1")];
    await expectDeleted();
    expect(cancelled()).toEqual(["sub_1"]);
});

it.each([
    ["has ended", [sub("sub_1", { status: "canceled" })]],
    ["is gone from a customer Stripe knows", []],
])("deletes when the stored subscription %s", async (_name, atStripe) => {
    subscriptions = atStripe;
    await expectDeleted();
    expect(cancel).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
});

describe("when Stripe knows neither the customer nor the subscription", () => {
    const anyway = () => deleteWorkspaceAction("w1", true);
    beforeEach(() => {
        knownCustomers = [];
        subscriptions = [];
    });
    const expectBothIdsReported = () => {
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                message: expect.stringMatching(/sub_1.*cus_1/),
            }),
            expect.anything(),
        );
    };

    it("refuses, and says that this may be confirmed", async () => {
        expect(await run()).toEqual({
            planUnknown: true,
            error: expect.stringMatching(/^Nothing was deleted.*no record/),
        });
        expect(db.workspace.delete).not.toHaveBeenCalled();
        expectBothIdsReported();
    });

    it("deletes once confirmed, and reports both ids", async () => {
        await expect(anyway()).rejects.toThrow("REDIRECT:/dashboard");
        expect(db.workspace.delete).toHaveBeenCalled();
        expectBothIdsReported();
    });

    it("takes nothing but true for a confirmation", async () => {
        expect(
            await deleteWorkspaceAction("w1", "yes" as unknown as boolean),
        ).toHaveProperty("planUnknown", true);
    });

    it("still cancels a plan that Stripe does know by then", async () => {
        subscriptions = [sub("sub_1")];
        await expect(anyway()).rejects.toThrow("REDIRECT:/dashboard");
        expect(cancelled()).toEqual(["sub_1"]);
    });
});

it.each([
    ["Stripe is unreachable", offline],
    ["Stripe refuses", refused],
])("a confirmation changes nothing when %s", async (_name, error) => {
    cancel.mockRejectedValue(error());
    const result = await deleteWorkspaceAction("w1", true);
    expect(result.error).toBeTruthy();
    expect(result).not.toHaveProperty("planUnknown");
    expect(db.workspace.delete).not.toHaveBeenCalled();
});

it.each([
    ["never paid", { plan: "FREE", stripeSubscriptionId: null }],
    ["whose plan ended", { plan: "FREE", status: "CANCELED" }],
])(
    "deletes a Free workspace %s with a customer Stripe does not know, and reports it",
    async (_name, row) => {
        knownCustomers = [];
        stored(row);
        await expectDeleted();
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError).toHaveBeenCalledWith(
            expect.stringContaining("Free workspace"),
            expect.objectContaining({
                message: expect.stringContaining("cus_1"),
            }),
            expect.anything(),
        );
    },
);

it.each([
    ["checkouts cannot be listed", listCheckouts],
    ["a checkout cannot be closed", expire],
    ["subscriptions cannot be listed", listSubscriptions],
])("deletes nothing when %s", async (_name, call) => {
    checkouts.push(openCheckout("cs_1"));
    call.mockImplementation(() => {
        throw offline();
    });
    expect(await run()).toEqual({
        error: expect.stringMatching(
            /could not reach Stripe.*Nothing was deleted/,
        ),
    });
    expect(db.workspace.delete).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledTimes(1);
});

describe("when the cancellation fails", () => {
    const failsWith = async (error: Error) => {
        cancel.mockRejectedValue(error);
        const result = await run();
        expect(db.workspace.delete).not.toHaveBeenCalled();
        return result.error;
    };

    it("says nothing was deleted if Stripe refused", async () => {
        expect(await failsWith(refused())).toMatch(
            /did not let us.*Nothing was deleted/,
        );
    });

    it.each([
        offline(),
        new StripeAPIError({
            type: "api_error",
            message: "oops",
            statusCode: 500,
        }),
        new StripeAPIError({
            type: "idempotency_error",
            message: "in use",
            statusCode: 409,
        }),
        new StripeAPIError({
            type: "invalid_request_error",
            message: "lock",
            statusCode: 429,
        }),
    ])("says the plan may have ended if that is unknown", async (error) => {
        expect(await failsWith(error)).toMatch(/may already have ended/);
    });

    it("says so too if an earlier one was cancelled", async () => {
        subscriptions.push(sub("sub_2"));
        cancel.mockResolvedValueOnce({});
        expect(await failsWith(refused())).toMatch(/may already have ended/);
    });
});

describe("without a Stripe call", () => {
    afterEach(() => {
        for (const call of Object.values(calls)) {
            expect(call).not.toHaveBeenCalled();
        }
    });

    it.each([
        ["has no billing row", null],
        [
            "has a row that names nothing at Stripe",
            { stripeCustomerId: null, stripeSubscriptionId: null },
        ],
    ])("deletes a workspace that %s", async (_name, row) => {
        stored(row);
        await expectDeleted();
    });

    const notConfigured = () =>
        jest
            .mocked(getStripeContext)
            .mockReturnValue({ success: false, error: "not configured" });

    it.each([
        ["active", {}],
        ["paused", { status: "CANCELED" }],
    ])(
        "refuses while a plan is stored as %s and Stripe is not set up",
        async (_name, row) => {
            notConfigured();
            stored(row);
            expect(await run()).toEqual({
                error: expect.stringMatching(/not set up.*Nothing was deleted/),
            });
            expect(db.workspace.delete).not.toHaveBeenCalled();
        },
    );

    it.each([
        ["ended", { plan: "FREE", status: "CANCELED" }],
        ["never paid", { plan: "FREE", stripeSubscriptionId: null }],
    ])("deletes when the plan %s and Stripe is not set up", async (_n, row) => {
        notConfigured();
        stored(row);
        await expectDeleted();
    });

    it("cancels nothing for someone who is not an admin", async () => {
        jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
        expect(await run()).toHaveProperty("error");
    });
});

it("deletes nothing for an admin demoted meanwhile", async () => {
    cancel.mockImplementation(async () => {
        db.workspaceMember.findFirst.mockResolvedValue(null);
    });
    expect(await run()).toEqual({
        error: expect.stringMatching(/no longer an admin.*plan was cancelled/),
    });
    expect(db.workspaceMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
            where: { workspaceId: "w1", userId: "u1", role: "ADMIN" },
        }),
    );
    expect(db.workspace.delete).not.toHaveBeenCalled();
});

it("takes the members lock, then locks links and members, before it checks and deletes", async () => {
    const order: string[] = [];
    db.$executeRaw.mockImplementation(async (_sql, name) => order.push(name));
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
        const text = sql.join("?");
        expect(text).toContain('ORDER BY "id" FOR UPDATE');
        order.push(/FROM "(\w+)"/.exec(text)?.[1] ?? text);
    });
    db.workspaceMember.findFirst.mockImplementation(async () => {
        order.push("check");
        return { id: "m1" };
    });
    db.workspace.delete.mockImplementation(async () => {
        order.push("delete");
    });
    await expectDeleted();
    expect(order).toEqual([
        "members:w1",
        "board:w1",
        "WorkspaceInvitation",
        "WorkspaceMember",
        "check",
        "delete",
    ]);
});

it("tells the slower of two admins deleting at once that it is gone", async () => {
    db.workspaceMember.findFirst.mockResolvedValue(null);
    db.workspace.findUnique.mockResolvedValue(null);
    expect(await run()).toEqual({
        error: "This workspace no longer exists",
    });
    expect(reportError).not.toHaveBeenCalled();
});

it.each([
    ["on Free", null, /at the same moment/],
    ["with a plan", {}, /plan was cancelled.*Try again/],
])("asks to try again after a deadlock %s", async (_name, row, message) => {
    stored(row);
    db.workspace.delete.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("deadlock", {
            code: "P2039",
            clientVersion: "test",
            meta: {
                driverAdapterError: Object.assign(new Error("postgres"), {
                    name: "DriverAdapterError",
                    cause: { originalCode: "40P01" },
                }),
            },
        }),
    );
    expect(await run()).toEqual({ error: expect.stringMatching(message) });
    expect(reportError).not.toHaveBeenCalled();
});

describe("a checkout paid between the first look and the delete", () => {
    beforeEach(() => {
        subscriptions = [];
        // Even the customer is new: it was not stored at the first look.
        stored({ plan: "FREE", stripeSubscriptionId: null });
        db.subscription.findUnique.mockResolvedValueOnce(null);
        db.workspace.delete.mockImplementation(async () => {
            subscriptions = [sub("sub_late")];
        });
    });

    it("is cancelled after the delete, and reported for a refund", async () => {
        await expectDeleted();
        expect(cancelled()).toEqual(["sub_late"]);
        expect(reportError).toHaveBeenCalledWith(
            expect.stringContaining("refund"),
            expect.objectContaining({
                message: expect.stringContaining("sub_late"),
            }),
            expect.anything(),
        );
    });

    it("is reported when Stripe fails, and the person still succeeds", async () => {
        listSubscriptions.mockImplementation(() => {
            throw offline();
        });
        await expectDeleted();
        expect(reportError).toHaveBeenCalledWith(
            expect.stringContaining("could not check"),
            expect.any(StripeConnectionError),
            expect.anything(),
        );
    });
});

it("says the plan ended when only the delete fails, and works the second time", async () => {
    db.workspace.delete.mockRejectedValueOnce(new Error("db down"));
    expect(await run()).toEqual({
        error: "The paid plan was cancelled, but the workspace could not be deleted. Try again.",
    });
    await expectDeleted();
    expect(cancel).toHaveBeenCalledTimes(1);
});
