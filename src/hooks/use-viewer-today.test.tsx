/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useViewerToday } from "@/hooks/use-viewer-today";

describe("useViewerToday", () => {
    afterEach(() => jest.useRealTimers());

    it("moves to the next day while the page stays open", () => {
        jest.useFakeTimers({ now: new Date("2026-12-22T23:59:30.000Z") });
        const { result } = renderHook(() => useViewerToday());
        expect(result.current).toBe(Date.UTC(2026, 11, 22));

        act(() => {
            jest.advanceTimersByTime(60_000);
        });
        expect(result.current).toBe(Date.UTC(2026, 11, 23));
    });
});
