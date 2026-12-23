/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useActivityStream } from "@/features/activity/hooks/use-activity-stream";
import type { ActivityPayload } from "@/features/activity/types";
import * as live from "@/test/fake-live-stream";

jest.mock("@/lib/live-stream", () =>
    jest.requireActual("@/test/fake-live-stream"),
);

const event = (id: string, hour: number, workspaceId = "w1") =>
    ({
        id,
        kind: "TASK_CREATED",
        workspaceId,
        subject: "Task",
        detail: null,
        href: null,
        createdAt: `2026-01-01T0${hour}:00:00.000Z`,
        actor: null,
    }) satisfies ActivityPayload;

const rendered = [event("a", 1)];

it("adds the events recorded while the stream was down", () => {
    const { result } = renderHook(() => useActivityStream("w1", rendered));
    expect(live.feeds()).toEqual([{ kind: "activity", workspaceId: "w1" }]);
    act(() => live.setStatus("offline"));
    expect(result.current.status).toBe("offline");

    act(() => {
        live.setStatus("live");
        live.emit("catch-up", {
            events: [event("other", 3, "w2"), event("b", 2), event("a", 1)],
        });
    });
    expect(result.current.status).toBe("live");
    expect(result.current.events.map((item) => item.id)).toEqual(["b", "a"]);

    act(() => live.emit("activity", event("c", 4)));
    expect(result.current.events[0]?.id).toBe("c");
});

it("stays offline once access is gone, although the stream goes on", () => {
    const { result } = renderHook(() => useActivityStream("w1", rendered));
    act(() => live.setStatus("periodic"));
    expect(result.current.status).toBe("live");
    act(() => {
        live.emit("revoked", { workspaceId: "w1" });
        live.setStatus("live");
    });
    expect(result.current.status).toBe("offline");
});
