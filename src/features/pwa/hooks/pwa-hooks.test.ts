/**
 * @jest-environment jsdom
 */
import { act, renderHook, waitFor } from "@testing-library/react";

import { listOutboxTasks, subscribeToOutbox } from "../lib/outbox";
import { useOnlineStatus } from "./use-online-status";
import { useOutboxTasks } from "./use-outbox-tasks";

jest.mock("../lib/outbox", () => ({
    listOutboxTasks: jest.fn(),
    subscribeToOutbox: jest.fn(),
}));

const entry = {
    key: "k1",
    userId: "a",
    workspaceId: "w1",
    task: { workspaceId: "w1", title: "Offline" },
    createdAt: 1,
    status: "pending" as const,
};

it("useOnlineStatus follows the browser", () => {
    const onLine = jest.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { result, unmount } = renderHook(() => useOnlineStatus());
    expect(result.current).toBe(true);

    onLine.mockReturnValue(false);
    act(() => {
        window.dispatchEvent(new Event("offline"));
    });
    expect(result.current).toBe(false);
    unmount();
});

it("useOutboxTasks loads, reloads on a change, and stops on unmount", async () => {
    const unsubscribe = jest.fn();
    let change: () => void = () => undefined;
    jest.mocked(subscribeToOutbox).mockImplementation((listener) => {
        change = listener;
        return unsubscribe;
    });
    jest.mocked(listOutboxTasks).mockResolvedValueOnce([entry]);

    const { result, unmount } = renderHook(() => useOutboxTasks("a", "w1"));
    expect(result.current).toEqual([]);
    await waitFor(() => expect(result.current).toEqual([entry]));

    jest.mocked(listOutboxTasks).mockResolvedValueOnce([]);
    act(() => change());
    await waitFor(() => expect(result.current).toEqual([]));

    unmount();
    expect(unsubscribe).toHaveBeenCalled();
});

it("useOutboxTasks is empty without IndexedDB", async () => {
    jest.mocked(subscribeToOutbox).mockReturnValue(() => undefined);
    jest.mocked(listOutboxTasks).mockRejectedValue(new Error("none"));
    const { result } = renderHook(() => useOutboxTasks("a", "w1"));
    await act(async () => undefined);
    expect(result.current).toEqual([]);
});
