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
jest.mock("@/lib/can-reach-server", () => ({
    canReachServer: async () => true,
}));
jest.mock("next/navigation", () => ({ useRouter: () => router }));

const initial = [makeTask({ id: "a" })];

function mount(canEdit = true) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <BoardStoreProvider initialTasks={initial}>
            {children}
        </BoardStoreProvider>
    );
    const { result, rerender, unmount } = renderHook(
        (props: { canEdit: boolean }) => {
            useBoardStream("w1", props.canEdit);
            return useBoardStoreApi();
        },
        { wrapper, initialProps: { canEdit } },
    );
    const store = result.current;
    return {
        store,
        rerender,
        unmount,
        ids: () => store.getState().tasks.map((t) => t.id),
    };
}

const emit = (...args: Parameters<typeof live.emit>) =>
    act(async () => live.emit(...args));

beforeEach(() => refresh.mockReset());

describe("useBoardStream", () => {
    it("applies the whole board, then changes and deletions", async () => {
        const { store, ids, unmount } = mount();
        expect(live.feeds()).toEqual([{ kind: "board", workspaceId: "w1" }]);
        await emit("board", { tasks: [makeTask({ id: "b" })] });
        expect(ids()).toEqual(["b"]);

        await emit("tasks", {
            tasks: [makeTask({ id: "c" })],
            removedIds: ["b"],
        });
        expect(ids()).toEqual(["c"]);
        expect(store.getState().tasks[0]?.updatedAt).toBeInstanceOf(Date);
        unmount();
        expect(live.feeds()).toEqual([]);
    });

    it("keeps a card created while the board was being read", async () => {
        const { store, ids } = mount();
        act(() => live.open());
        act(() => store.getState().applyTasks([makeTask({ id: "mine" })]));
        await emit("board", { tasks: initial });
        expect(ids()).toEqual(["a", "mine"]);
        act(() => live.open());
        await emit("board", { tasks: initial });
        expect(ids()).toEqual(["a"]);
    });

    it("is live only from the board's arrival until the stream stops", async () => {
        const { store } = mount();
        act(() => live.setStatus("live"));
        expect(store.getState().isLive).toBe(false);
        await emit("board", { tasks: [] });
        expect(store.getState().isLive).toBe(true);
        act(() => live.setStatus("periodic"));
        expect(store.getState().isLive).toBe(false);
    });

    it("refuses a frame it cannot read, so the stream starts over", () => {
        const { ids } = mount();
        expect(() => live.emit("tasks", { tasks: [{ id: 1 }] })).toThrow();
        expect(ids()).toEqual(["a"]);
    });

    it("refreshes the page once its reader may edit more or less than it shows", async () => {
        const { rerender } = mount(true);
        await emit("role", { role: "MEMBER" });
        await emit("role", { role: "ADMIN" });
        expect(refresh).not.toHaveBeenCalled();
        await emit("role", { role: "GUEST" });
        expect(refresh).toHaveBeenCalledTimes(1);

        rerender({ canEdit: false });
        await emit("role", { role: "GUEST" });
        expect(refresh).toHaveBeenCalledTimes(1);
        await emit("role", { role: "MEMBER" });
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it("refreshes the page when access is revoked", async () => {
        mount();
        await emit("revoked", { workspaceId: "w1" });
        expect(refresh).toHaveBeenCalledTimes(1);
    });
});
