import { GET, maxDuration } from "@/app/api/live/route";
import { getActivityEventsForUser } from "@/features/activity/queries/get-activity-events";
import { getNotificationsForUser } from "@/features/notification/queries/get-notifications";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { activityBus } from "@/lib/activity-bus";
import { boardBus } from "@/lib/board-bus";
import { notificationBus } from "@/lib/notification-bus";
import { auth, signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRoleForUser: jest.fn(),
}));
jest.mock("@/features/activity/queries/get-activity-events", () => ({
    getActivityEventsForUser: jest.fn(),
}));
jest.mock("@/features/notification/queries/get-notifications", () => ({
    getNotificationsForUser: jest.fn(),
}));

const role = jest.mocked(getWorkspaceRoleForUser);
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function open(query = "") {
    const controller = new AbortController();
    const response = await GET(
        new Request(`http://app.test/api/live${query}`, {
            signal: controller.signal,
        }),
    );
    return { controller, response };
}

/** Lets the stream open, ends it, and returns the names of its frames. */
async function framesOf({
    controller,
    response,
}: Awaited<ReturnType<typeof open>>) {
    await settle();
    controller.abort();
    const text = await response.text();
    return [...text.matchAll(/^event: (.+)$/gm)].map(([, name]) => name);
}

beforeEach(() => {
    resetDb();
    auth.mockReset();
    signInAs("u1");
    role.mockReset().mockResolvedValue("MEMBER");
    jest.mocked(getNotificationsForUser).mockResolvedValue({
        notifications: [],
        unreadCount: 0,
        unreadByWorkspace: {},
    });
    jest.mocked(getActivityEventsForUser).mockResolvedValue([]);
    db.task.findMany.mockResolvedValue([]);
});

it("refuses a visitor who is not signed in", async () => {
    auth.mockResolvedValue(null);
    expect((await open()).response.status).toBe(401);
});

it("refuses a query it does not understand", async () => {
    expect((await open("?board=")).response.status).toBe(400);
});

it("carries the inbox and the board together, and lets go of both", async () => {
    const stream = await open("?board=w1");
    expect(notificationBus.subscriberCount("u1")).toBe(1);
    expect(boardBus.subscriberCount("w1")).toBe(1);
    expect(await framesOf(stream)).toEqual(["ready", "inbox", "role", "board"]);
    expect(notificationBus.subscriberCount("u1")).toBe(0);
    expect(boardBus.subscriberCount("w1")).toBe(0);
});

it("goes on with the inbox for someone who cannot open the workspace", async () => {
    role.mockResolvedValue(null);
    const stream = await open("?board=w1&activity=w1");
    await settle();
    expect(notificationBus.subscriberCount("u1")).toBe(1);
    expect(boardBus.subscriberCount("w1")).toBe(0);
    expect(activityBus.subscriberCount("w1")).toBe(0);
    expect(await framesOf(stream)).toEqual([
        "ready",
        "inbox",
        "revoked",
        "revoked",
    ]);
});

it.each([
    ["", ["ready", "inbox", "renew"]],
    ["?activity=w1", ["ready", "inbox", "catch-up", "renew"]],
    ["?board=w1", ["ready", "inbox", "role", "board", "renew"]],
])("ends /api/live%s when access must be checked again", async (query, all) => {
    jest.useFakeTimers();
    const { response } = await open(query);
    // Well before the host would cut it off, which sends no `renew`.
    await jest.advanceTimersByTimeAsync((maxDuration - 15) * 1000);
    jest.useRealTimers();
    // Only ends if the stream closed itself.
    const text = await response.text();
    const names = [...text.matchAll(/^event: (.+)$/gm)].map(([, name]) => name);
    expect(names).toEqual(all);
});

it("ends within five minutes of the session's last check", async () => {
    jest.useFakeTimers();
    auth.mockResolvedValue({
        user: { id: "u1" },
        checkedAt: Date.now() - 50_000,
    });
    const { response } = await open();
    await jest.advanceTimersByTimeAsync(250_000);
    jest.useRealTimers();
    expect(await response.text()).toContain("event: renew");
});
