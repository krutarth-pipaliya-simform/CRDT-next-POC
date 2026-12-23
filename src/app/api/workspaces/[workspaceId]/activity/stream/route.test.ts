import { getActivityEventsForUser } from "@/features/activity/queries/get-activity-events";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { GET } from "./route";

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

/** Everything the stream sends until its access expires, as event names. */
async function eventsOf(query: string): Promise<string[]> {
    const response = await GET(
        new Request(`http://app.test/stream${query}`, {
            signal: new AbortController().signal,
        }),
        { params: Promise.resolve({ workspaceId: "w1" }) },
    );
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    // Only ends if the stream closed itself.
    const text = await response.text();
    return [...text.matchAll(/^event: (.+)$/gm)].map(([, name]) => name);
}

beforeEach(() => {
    resetDb();
    jest.useFakeTimers();
    signInAs("u1");
    jest.mocked(getWorkspaceRoleForUser).mockResolvedValue("MEMBER");
    jest.mocked(getActivityEventsForUser).mockResolvedValue([]);
    db.task.findMany.mockResolvedValue([]);
});

afterEach(() => jest.useRealTimers());

it("catches the activity feed up, and ends when access must be checked again", async () => {
    expect(await eventsOf("")).toEqual(["ready", "catch-up", "renew"]);
    expect(db.task.findMany).not.toHaveBeenCalled();
});

it("opens the board stream with the board alone, and ends it the same way", async () => {
    expect(await eventsOf("?board=1")).toEqual(["ready", "board", "renew"]);
    expect(getActivityEventsForUser).not.toHaveBeenCalled();
});
