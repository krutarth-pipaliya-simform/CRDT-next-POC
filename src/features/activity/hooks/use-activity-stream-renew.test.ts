/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useActivityStream } from "./use-activity-stream";

class FakeSource extends EventTarget {
    static all: FakeSource[] = [];
    close = jest.fn();
    constructor() {
        super();
        FakeSource.all.push(this);
    }
}

it("reconnects at once when the server asks it to renew", () => {
    Object.assign(globalThis, { EventSource: FakeSource });
    const { result, unmount } = renderHook(() => useActivityStream("w1", []));
    act(() => void FakeSource.all[0].dispatchEvent(new Event("ready")));
    act(() => void FakeSource.all[0].dispatchEvent(new Event("renew")));
    expect(FakeSource.all[0].close).toHaveBeenCalled();
    expect(FakeSource.all).toHaveLength(2);
    act(() => void FakeSource.all[1].dispatchEvent(new Event("ready")));
    expect(result.current.status).toBe("live");
    unmount();
});
