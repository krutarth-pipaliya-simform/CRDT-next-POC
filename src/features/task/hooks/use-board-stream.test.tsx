/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

import { useBoardStream } from "@/features/task/hooks/use-board-stream";
import {
    BoardStoreProvider,
    useBoardStoreApi,
} from "@/features/task/stores/board-store-provider";
import { makeTask } from "@/test/factories";
import * as live from "@/test/fake-live-stream";

jest.mock("@/lib/live-stream", () =>
    jest.requireActual("@/test/fake-live-stream"),
);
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

const emit = (...args: Parameters<typeof live.emit>) =>
    act(() => live.emit(...args));

beforeEach(() => refresh.mockReset());

describe("useBoardStream", () => {
    it("applies the whole board, then changes and deletions", () => {
        const { store, ids, unmount } = mount();
        expect(live.feeds()).toEqual([{ kind: "board", workspaceId: "w1" }]);
        emit("board", { tasks: [makeTask({ id: "b" })] });
        expect(ids()).toEqual(["b"]);

        emit("tasks", { tasks: [makeTask({ id: "c" })], removedIds: ["b"] });
        expect(ids()).toEqual(["c"]);
        expect(store.getState().tasks[0]?.updatedAt).toBeInstanceOf(Date);
        unmount();
        expect(live.feeds()).toEqual([]);
    });

    it("is live only from the board's arrival until the stream stops", () => {
        const { store } = mount();
        act(() => live.setStatus("live"));
        expect(store.getState().isLive).toBe(false);
        emit("board", { tasks: [] });
        expect(store.getState().isLive).toBe(true);
        act(() => live.setStatus("periodic"));
        expect(store.getState().isLive).toBe(false);
    });

    it("refuses a frame it cannot read, so the stream starts over", () => {
        const { ids } = mount();
        expect(() => live.emit("tasks", { tasks: [{ id: 1 }] })).toThrow();
        expect(ids()).toEqual(["a"]);
    });

    it("refreshes the page when access is revoked", () => {
        mount();
        emit("revoked", { workspaceId: "w1" });
        expect(refresh).toHaveBeenCalledTimes(1);
    });
});
