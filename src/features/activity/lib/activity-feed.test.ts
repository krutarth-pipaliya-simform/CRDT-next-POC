import { subscribeActivityFeed } from "@/features/activity/lib/activity-feed";
import { getActivityEventsForUser } from "@/features/activity/queries/get-activity-events";
import type { ActivityPayload } from "@/features/activity/types";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { activityBus } from "@/lib/activity-bus";
import type { SseFeed } from "@/lib/sse-stream";

jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/features/activity/queries/get-activity-events", () => ({
    getActivityEventsForUser: jest.fn(),
}));
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRoleForUser: jest.fn(),
}));

const role = jest.mocked(getWorkspaceRoleForUser);
const read = jest.mocked(getActivityEventsForUser);
const settle = () => new Promise((resolve) => setImmediate(resolve));
const event = (id: string): ActivityPayload => ({
    id,
    kind: "TASK_CREATED",
    workspaceId: "w1",
    subject: "Task",
    detail: null,
    href: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    actor: null,
});

let feed: SseFeed | null = null;
function open() {
    const channel = { send: jest.fn(), close: jest.fn() };
    feed = subscribeActivityFeed(channel, "u1", "w1");
    return channel;
}

beforeEach(() => {
    role.mockReset().mockResolvedValue("GUEST");
    read.mockReset().mockResolvedValue([event("a")]);
});
afterEach(() => feed?.stop());

it("sends the latest events first, then what happened meanwhile", async () => {
    const channel = open();
    activityBus.publish("w1", event("b"));
    await settle();
    activityBus.publish("w1", event("c"));
    expect(channel.send.mock.calls).toEqual([
        ["catch-up", { events: [event("a")] }],
        ["activity", event("b")],
        ["activity", event("c")],
    ]);
});

it("sends nothing to someone who cannot open the workspace", async () => {
    role.mockResolvedValue(null);
    const channel = open();
    await settle();
    activityBus.publish("w1", event("b"));
    expect(channel.send.mock.calls).toEqual([
        ["revoked", { workspaceId: "w1" }],
    ]);
    expect(read).not.toHaveBeenCalled();
    expect(channel.close).not.toHaveBeenCalled();
});

it("ends when a later check finds no access, not when one fails", async () => {
    const channel = open();
    await settle();
    role.mockRejectedValueOnce(new Error("down"));
    feed?.recheck();
    await settle();
    expect(activityBus.subscriberCount("w1")).toBe(1);

    role.mockResolvedValue(null);
    feed?.recheck();
    await settle();
    expect(channel.send).toHaveBeenLastCalledWith("revoked", {
        workspaceId: "w1",
    });
    expect(activityBus.subscriberCount("w1")).toBe(0);
});

it("ends the stream when the first read fails, so the client asks again", async () => {
    read.mockRejectedValue(new Error("down"));
    const channel = open();
    await settle();
    expect(channel.close).toHaveBeenCalledTimes(1);
});
