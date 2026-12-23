/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useActivityStream } from "@/features/activity/hooks/use-activity-stream";
import type { ActivityPayload } from "@/features/activity/types";
import { FakeEventSource } from "@/test/fake-event-source";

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

beforeEach(() => {
    jest.useFakeTimers();
    FakeEventSource.instances = [];
    Object.defineProperty(window, "EventSource", {
        configurable: true,
        value: FakeEventSource,
    });
});
afterEach(() => jest.useRealTimers());

it("adds the events recorded while the stream was down", () => {
    const { result } = renderHook(() => useActivityStream("w1", rendered));
    act(() => FakeEventSource.latest().onopen?.());
    act(() => FakeEventSource.latest().onerror?.());
    act(() => jest.advanceTimersByTime(5_000));
    expect(FakeEventSource.instances).toHaveLength(2);

    act(() => {
        FakeEventSource.latest().onopen?.();
        FakeEventSource.latest().emit("catch-up", {
            events: [event("other", 3, "w2"), event("b", 2), event("a", 1)],
        });
    });
    expect(result.current.status).toBe("live");
    expect(result.current.events.map((item) => item.id)).toEqual(["b", "a"]);
});
