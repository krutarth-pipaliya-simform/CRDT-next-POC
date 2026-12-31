/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useRetrier } from "@/hooks/use-retrier";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const online = () =>
    act(async () => {
        window.dispatchEvent(new Event("online"));
    });

it("attempts owed work with the latest callback when the browser is online again", async () => {
    const first = jest.fn().mockResolvedValue(true);
    const second = jest.fn().mockResolvedValue(true);
    const { result, rerender } = renderHook(
        ({ attempt }) => useRetrier(attempt),
        { initialProps: { attempt: first } },
    );
    await online();
    rerender({ attempt: second });
    act(() => result.current.arm());
    await online();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    act(() => result.current.run());
    act(() => result.current.nudge());
    expect(second).toHaveBeenCalledTimes(2);
});

it("drops owed work on unmount", async () => {
    const attempt = jest.fn().mockResolvedValue(true);
    const { result, unmount } = renderHook(() => useRetrier(attempt));
    act(() => result.current.arm());
    unmount();
    await online();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(attempt).not.toHaveBeenCalled();
});
