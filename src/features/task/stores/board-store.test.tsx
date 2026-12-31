/**
 * @jest-environment jsdom
 */
import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import type { ColumnItems } from "@/features/task/lib/board-dnd";
import {
    createBoardStore,
    filterTasks,
} from "@/features/task/stores/board-store";
import {
    BoardStoreProvider,
    useBoardStore,
    useBoardStoreApi,
} from "@/features/task/stores/board-store-provider";
import { makeTask } from "@/test/factories";

const items = (overrides: Partial<ColumnItems> = {}): ColumnItems => ({
    BACKLOG: [],
    TODO: [],
    IN_PROGRESS: [],
    REVIEW: [],
    DONE: [],
    ...overrides,
});

describe("filterTasks", () => {
    const assignee = {
        id: "m1",
        userId: "u1",
        user: { id: "u1", name: "Grace Hopper", image: null },
    };
    const tasks = [
        makeTask({ id: "a", title: "Fix login", description: "OAuth bug" }),
        makeTask({ id: "b", title: "Docs", assignee, assigneeId: "m1" }),
        makeTask({ id: "c", title: "Misc" }),
    ];

    it("returns everything for a blank query", () => {
        expect(filterTasks(tasks, "")).toBe(tasks);
        expect(filterTasks(tasks, "   ")).toBe(tasks);
    });

    it("matches title, description and assignee name case-insensitively", () => {
        expect(filterTasks(tasks, "LOGIN").map((t) => t.id)).toEqual(["a"]);
        expect(filterTasks(tasks, "oauth").map((t) => t.id)).toEqual(["a"]);
        expect(filterTasks(tasks, "hopper").map((t) => t.id)).toEqual(["b"]);
        expect(filterTasks(tasks, "zzz")).toEqual([]);
    });

    it("ignores spaces around the query but not inside it", () => {
        expect(filterTasks(tasks, "login ").map((t) => t.id)).toEqual(["a"]);
        expect(filterTasks(tasks, "  oauth").map((t) => t.id)).toEqual(["a"]);
        expect(filterTasks(tasks, " fix login ").map((t) => t.id)).toEqual([
            "a",
        ]);
        expect(filterTasks(tasks, "fixlogin")).toEqual([]);
    });
});

describe("createBoardStore", () => {
    it("starts seeded with no dialogs open and no drag", () => {
        const store = createBoardStore([makeTask()]);
        expect(store.getState()).toMatchObject({
            searchQuery: "",
            selectedTask: null,
            isCreateOpen: false,
            createDefaultStatus: "TODO",
            activeTask: null,
            dragItems: null,
        });
        expect(store.getState().tasks).toHaveLength(1);
    });

    describe("server updates", () => {
        const at = (ms: number) => new Date(ms);
        const ids = (store: ReturnType<typeof createBoardStore>) =>
            store.getState().tasks.map((t) => t.id);
        const find = (store: ReturnType<typeof createBoardStore>, id: string) =>
            store.getState().tasks.find((t) => t.id === id);

        it("adds, updates and removes tasks", () => {
            const store = createBoardStore([makeTask({ id: "a" })]);
            store
                .getState()
                .applyTasks([
                    makeTask({ id: "b" }),
                    makeTask({ id: "a", title: "Renamed" }),
                ]);
            expect(ids(store)).toEqual(["a", "b"]);
            expect(find(store, "a")?.title).toBe("Renamed");

            store.getState().removeTasks(["b"]);
            expect(ids(store)).toEqual(["a"]);
        });

        it("ignores a version older than the one it has", () => {
            const store = createBoardStore([
                makeTask({ id: "a", title: "New", updatedAt: at(20) }),
            ]);
            const old = makeTask({ id: "a", title: "Old", updatedAt: at(10) });
            store.getState().applyTasks([old]);
            store.getState().syncTasks([old]);
            store.getState().replaceTasks([old]);
            expect(find(store, "a")?.title).toBe("New");
        });

        it("never revives a deleted task from an older list", () => {
            const task = makeTask({ id: "a" });
            const store = createBoardStore([task]);
            store.getState().removeTasks(["a"]);
            store.getState().applyTasks([task]);
            store.getState().syncTasks([task]);
            store.getState().replaceTasks([task]);
            expect(ids(store)).toEqual([]);
        });

        it("keeps a task a rendered list lacks only while the stream is live", () => {
            const store = createBoardStore([makeTask({ id: "a" })]);
            store.getState().setLive(true);
            store.getState().syncTasks([makeTask({ id: "b" })]);
            expect(ids(store)).toEqual(["a", "b"]);

            store.getState().setLive(false);
            store.getState().syncTasks([makeTask({ id: "b" })]);
            expect(ids(store)).toEqual(["b"]);
        });

        it("drops what is missing from a whole board", () => {
            const store = createBoardStore([makeTask({ id: "a" })]);
            store.getState().setLive(true);
            store.getState().replaceTasks([makeTask({ id: "b" })]);
            expect(ids(store)).toEqual(["b"]);
        });

        it("keeps a task that is newer than the read of the whole board", () => {
            const store = createBoardStore([makeTask({ id: "a" })]);
            store.getState().expectBoard();
            store.getState().applyTasks([makeTask({ id: "mine" })]);
            store.getState().replaceTasks([makeTask({ id: "b" })]);
            expect(ids(store)).toEqual(["b", "mine"]);

            // A board asked for after it arrived does know about it.
            store.getState().expectBoard();
            store.getState().replaceTasks([makeTask({ id: "b" })]);
            expect(ids(store)).toEqual(["b"]);
        });

        it("keeps an offline task that came with a page list meanwhile", () => {
            // The service worker sends it and the page refreshes, so
            // `applyTasks` never sees it.
            const store = createBoardStore([makeTask({ id: "a" })]);
            store.getState().expectBoard();
            store
                .getState()
                .syncTasks([makeTask({ id: "a" }), makeTask({ id: "sent" })]);
            store.getState().replaceTasks([makeTask({ id: "a" })]);
            expect(ids(store)).toEqual(["a", "sent"]);
        });

        it("keeps the open task current, and keeps it after a delete", () => {
            const task = makeTask({ id: "a" });
            const store = createBoardStore([task]);
            store.getState().openTask(task);
            store.getState().applyTasks([{ ...task, title: "Renamed" }]);
            expect(store.getState().selectedTask?.title).toBe("Renamed");
            store.getState().removeTasks(["a"]);
            expect(store.getState().selectedTask?.title).toBe("Renamed");
        });
    });

    describe("placeTask / settlePlacement", () => {
        const start = () =>
            createBoardStore([
                makeTask({ id: "a", status: "TODO", position: 10 }),
            ]);
        const place = (
            store: ReturnType<typeof createBoardStore>,
            position: number,
        ) => {
            const placement = store.getState().placeTask("a", "DONE", position);
            if (!placement) throw new Error("No placement");
            return placement;
        };

        it("shows the drop through live updates until it is saved", () => {
            const store = start();
            const placement = place(store, 99);
            store
                .getState()
                .applyTasks([
                    makeTask({ id: "a", title: "Renamed", position: 10 }),
                ]);
            expect(store.getState().tasks[0]).toMatchObject({
                title: "Renamed",
                status: "DONE",
                position: 99,
            });

            store
                .getState()
                .settlePlacement(
                    "a",
                    placement,
                    makeTask({ id: "a", status: "DONE", position: 100 }),
                );
            expect(store.getState().tasks[0]).toMatchObject({
                status: "DONE",
                position: 100,
            });
        });

        it("goes back to where the server has the card after a failure", () => {
            const store = start();
            const placement = place(store, 99);
            // Someone else moved it while this move was failing.
            store
                .getState()
                .applyTasks([
                    makeTask({ id: "a", status: "REVIEW", position: 5 }),
                ]);
            store.getState().settlePlacement("a", placement);
            expect(store.getState().tasks[0]).toMatchObject({
                status: "REVIEW",
                position: 5,
            });
        });

        it("keeps a second move when the first one settles", () => {
            const store = start();
            const first = place(store, 99);
            place(store, 200);
            store.getState().settlePlacement("a", first);
            expect(store.getState().tasks[0]?.position).toBe(200);
        });

        it("returns null for an unknown task and changes nothing", () => {
            const store = start();
            expect(store.getState().placeTask("zzz", "DONE", 1)).toBeNull();
            expect(store.getState().tasks[0]?.status).toBe("TODO");
        });
    });

    it("tracks search, the detail dialog and the create dialog", () => {
        const store = createBoardStore([]);
        const task = makeTask();

        store.getState().setSearchQuery("x");
        store.getState().openTask(task);
        store.getState().openCreate("REVIEW");
        expect(store.getState()).toMatchObject({
            searchQuery: "x",
            selectedTask: task,
            isCreateOpen: true,
            createDefaultStatus: "REVIEW",
        });

        store.getState().closeTask();
        store.getState().closeCreate();
        expect(store.getState().selectedTask).toBeNull();
        expect(store.getState().isCreateOpen).toBe(false);
    });

    describe("drag preview", () => {
        const start = () => {
            const task = makeTask({ id: "a", status: "TODO" });
            const store = createBoardStore([task]);
            const layout = items({ TODO: ["a", "b"], DONE: ["c", "d"] });
            store.getState().startDrag(task, layout);
            return store;
        };

        it("remembers where the drag began", () => {
            const store = start();
            expect(store.getState().overColumn).toBe("TODO");
            expect(store.getState().dragStartItems).toBe(
                store.getState().dragItems,
            );
        });

        it("moves the ghost above the card it is over", () => {
            const store = start();
            store.getState().previewDragOver("a", "d", false);
            expect(store.getState().dragItems).toMatchObject({
                TODO: ["b"],
                DONE: ["c", "a", "d"],
            });
        });

        it("moves the ghost below when the pointer is below centre", () => {
            const store = start();
            store.getState().previewDragOver("a", "d", true);
            expect(store.getState().dragItems?.DONE).toEqual(["c", "d", "a"]);
        });

        it("drops into an empty column by its status id", () => {
            const store = start();
            store.getState().previewDragOver("a", "REVIEW", false);
            expect(store.getState().dragItems?.REVIEW).toEqual(["a"]);
            expect(store.getState().dragItems?.TODO).toEqual(["b"]);
        });

        it("ignores a hover inside the same column or over unknown ids", () => {
            const store = start();
            const before = store.getState().dragItems;
            store.getState().previewDragOver("a", "b", true);
            store.getState().previewDragOver("a", "ghost", true);
            store.getState().previewDragOver("ghost", "c", true);
            expect(store.getState().dragItems).toBe(before);
        });

        it("ignores previews when no drag is active", () => {
            const store = createBoardStore([]);
            store.getState().previewDragOver("a", "b", false);
            expect(store.getState().dragItems).toBeNull();
        });

        it("sets the column outline and resets everything on drop", () => {
            const store = start();
            store.getState().setOverColumn("DONE");
            expect(store.getState().overColumn).toBe("DONE");

            store.getState().resetDrag();
            expect(store.getState()).toMatchObject({
                activeTask: null,
                dragItems: null,
                overColumn: null,
                dragStartItems: null,
            });
        });
    });
});

describe("BoardStoreProvider", () => {
    const tasks = [makeTask({ id: "a" })];

    it("exposes a selector hook over the seeded store", () => {
        const wrapper = ({ children }: { children: ReactNode }) => (
            <BoardStoreProvider initialTasks={tasks}>
                {children}
            </BoardStoreProvider>
        );
        const { result } = renderHook(() => useBoardStore((s) => s.tasks), {
            wrapper,
        });
        expect(result.current).toBe(tasks);
    });

    it("adopts a new server list but not a re-render of the same one", () => {
        function Probe() {
            const api = useBoardStoreApi();
            const count = useBoardStore((s) => s.tasks.length);
            return (
                <button
                    onClick={() =>
                        api.getState().applyTasks([makeTask({ id: "x" })])
                    }
                >
                    {count}
                </button>
            );
        }
        const tree = (list: typeof tasks) => (
            <BoardStoreProvider initialTasks={list}>
                <Probe />
            </BoardStoreProvider>
        );

        const { rerender } = render(tree(tasks));
        act(() => screen.getByRole("button").click());
        expect(screen.getByRole("button")).toHaveTextContent("2");

        rerender(tree(tasks));
        expect(screen.getByRole("button")).toHaveTextContent("2");

        rerender(
            tree([
                makeTask({ id: "n1" }),
                makeTask({ id: "n2" }),
                makeTask({ id: "n3" }),
            ]),
        );
        expect(screen.getByRole("button")).toHaveTextContent("3");
    });

    it("throws a clear error outside the provider", () => {
        const spy = jest.spyOn(console, "error").mockImplementation(() => {});
        expect(() => renderHook(() => useBoardStore((s) => s.tasks))).toThrow(
            "useBoardStore must be used within BoardStoreProvider",
        );
        spy.mockRestore();
    });
});
