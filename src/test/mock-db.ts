/**
 * A stand-in for the Prisma client (`@/lib/db`) so unit tests never touch a
 * database. Install it with:
 *
 *     jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
 *
 * Every method is a bare `jest.fn()`; tests set the return values they need
 * and call `resetDb()` in `beforeEach` to drop them between tests. After it,
 * `$transaction` runs its callback with this same `db`.
 */
function model() {
    return {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
        create: jest.fn(),
        createMany: jest.fn(),
        createManyAndReturn: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        updateManyAndReturn: jest.fn(),
        upsert: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
    };
}

export const db = {
    user: model(),
    account: model(),
    verificationToken: model(),
    workspace: model(),
    workspaceMember: model(),
    workspaceInvitation: model(),
    task: model(),
    document: model(),
    message: model(),
    chatReadCursor: model(),
    notification: model(),
    activityEvent: model(),
    subscription: model(),
    stripeWebhookEvent: model(),
    pushSubscription: model(),
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
};

export function resetDb(): void {
    for (const value of Object.values(db)) {
        if (typeof value === "function") {
            value.mockReset();
        } else {
            Object.values(value).forEach((method) => method.mockReset());
        }
    }
    db.$transaction.mockImplementation((work: unknown) =>
        typeof work === "function"
            ? work(db)
            : Promise.all(Array.isArray(work) ? work : []),
    );
}
