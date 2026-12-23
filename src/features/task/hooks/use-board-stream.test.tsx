/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

import {
    HIDDEN_GRACE_MS,
    useBoardStream,
} from "@/features/task/hooks/use-board-stream";
import {
    BoardStoreProvider,
    useBoardStoreApi,
} from "@/features/task/stores/board-store-provider";
import { makeTask } from "@/test/factories";
import { FakeEventSource } from "@/test/fake-event-source";

const refresh = jest.fn();
const router = { refresh };
jest.mock("next/navigation", () => ({ useRouter: () => router }));

const initial = [makeTask({ id: "a" })];

function mount() {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <BoardStoreProvider initialTasks={initial}>
            {children}
        </BoardStoreProvider>
    );
    const { result, unmount } = renderHook(
        () => {
            useBoardStream("w1");
            return useBoardStoreApi();
        },
        { wrapper },
    );
    const store = result.current;
    return {
        store,
        unmount,
        ids: () => store.getState().tasks.map((t) => t.id),
    };
}

const emit = (type: string, data: unknown) =>
    act(() => FakeEventSource.latest().emit(type, data));

function setHidden(hidden: boolean) {
    Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => hidden,
    });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

beforeEach(() => {
    jest.useFakeTimers();
    refresh.mockReset();
    FakeEventSource.instances = [];
    Object.assign(globalThis, { EventSource: FakeEventSource });
});
afterEach(() => {
    setHidden(false);
    jest.useRealTimers();
});

describe("useBoardStream", () => {
    it("applies the whole board, then changes and deletions", () => {
        const { store, ids } = mount();
        expect(FakeEventSource.latest().url).toBe(
            "/api/workspaces/w1/activity/stream?board=1",
        );
        emit("board", { tasks: [makeTask({ id: "b" })] });
        expect(ids()).toEqual(["b"]);
        expect(store.getState().isLive).toBe(true);

        emit("tasks", { tasks: [makeTask({ id: "c" })], removedIds: ["b"] });
        expect(ids()).toEqual(["c"]);
        expect(store.getState().tasks[0]?.updatedAt).toBeInstanceOf(Date);
    });

    it("reconnects with a growing delay, and at once when back online", () => {
        const { store } = mount();
        act(() => FakeEventSource.latest().onerror?.());
        expect(store.getState().isLive).toBe(false);
        act(() => void jest.advanceTimersByTime(2_000));
        expect(FakeEventSource.instances).toHaveLength(2);

        act(() => FakeEventSource.latest().onerror?.());
        act(() => void jest.advanceTimersByTime(3_900));
        expect(FakeEventSource.instances).toHaveLength(2);
        act(() => void window.dispatchEvent(new Event("online")));
        expect(FakeEventSource.instances).toHaveLength(3);
        // The scheduled retry does not open a second stream.
        act(() => void jest.advanceTimersByTime(60_000));
        expect(FakeEventSource.instances).toHaveLength(3);
    });

    it("starts over after a frame it cannot read", () => {
        const spy = jest.spyOn(console, "error").mockImplementation(() => {});
        const { ids } = mount();
        const broken = FakeEventSource.latest();
        emit("tasks", { tasks: [{ id: 1 }] });
        expect(broken.isClosed).toBe(true);
        expect(ids()).toEqual(["a"]);
        act(() => void jest.advanceTimersByTime(2_000));
        expect(FakeEventSource.instances).toHaveLength(2);
        spy.mockRestore();
    });

    it("stops for good and refreshes the page when access is revoked", () => {
        mount();
        emit("revoked", {});
        expect(refresh).toHaveBeenCalledTimes(1);
        act(() => void window.dispatchEvent(new Event("online")));
        act(() => void jest.advanceTimersByTime(60_000));
        expect(FakeEventSource.instances).toHaveLength(1);
    });

    it("opens a new stream at once on renew", () => {
        mount();
        emit("renew", {});
        expect(FakeEventSource.instances).toHaveLength(2);
        expect(FakeEventSource.instances[0]?.isClosed).toBe(true);
    });

    it("lets go of the stream while hidden and reconnects when shown", () => {
        mount();
        setHidden(true);
        act(() => void jest.advanceTimersByTime(HIDDEN_GRACE_MS));
        expect(FakeEventSource.latest().isClosed).toBe(true);
        act(() => void window.dispatchEvent(new Event("online")));
        expect(FakeEventSource.instances).toHaveLength(1);
        setHidden(false);
        expect(FakeEventSource.instances).toHaveLength(2);
    });

    it("keeps the stream through a quick look at another tab", () => {
        mount();
        setHidden(true);
        setHidden(false);
        act(() => void jest.advanceTimersByTime(HIDDEN_GRACE_MS));
        expect(FakeEventSource.instances).toHaveLength(1);
        expect(FakeEventSource.latest().isClosed).toBe(false);
    });

    it("closes on unmount", () => {
        const { unmount } = mount();
        unmount();
        expect(FakeEventSource.latest().isClosed).toBe(true);
    });
});
