/**
 * @jest-environment jsdom
 */
import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import { markAllNotificationsReadAction } from "@/features/notification/actions/mark-all-notifications-read";
import { markNotificationReadAction } from "@/features/notification/actions/mark-notification-read";
import {
    createNotificationStore,
    mergeNotifications,
    NOTIFICATION_STORE_LIMIT,
    reconcileNotifications,
} from "@/features/notification/stores/notification-store";
import {
    notificationSignature,
    NotificationStoreProvider,
    useNotificationStore,
    useNotificationStoreApi,
} from "@/features/notification/stores/notification-store-provider";
import { makeNotificationPayload } from "@/test/factories";

jest.mock("@/features/notification/actions/mark-notification-read", () => ({
    markNotificationReadAction: jest.fn(),
}));
jest.mock(
    "@/features/notification/actions/mark-all-notifications-read",
    () => ({ markAllNotificationsReadAction: jest.fn() }),
);

const markOne = jest.mocked(markNotificationReadAction);
const markAll = jest.mocked(markAllNotificationsReadAction);

const n = (id: string, createdAt: string, extra = {}) =>
    makeNotificationPayload({ id, createdAt, ...extra });

const unread = (w1: number) => ({
    unreadCount: w1,
    unreadByWorkspace: { w1 },
});

describe("mergeNotifications", () => {
    it("sorts newest first and lets incoming rows replace base rows", () => {
        const merged = mergeNotifications(
            [n("a", "2026-01-01T00:00:00Z"), n("b", "2026-01-03T00:00:00Z")],
            [
                n("a", "2026-01-01T00:00:00Z", { readAt: "x" }),
                n("c", "2026-01-02T00:00:00Z"),
            ],
        );
        expect(merged.map((item) => item.id)).toEqual(["b", "c", "a"]);
        expect(merged.find((item) => item.id === "a")?.readAt).toBe("x");
    });

    it("caps the list at the limit", () => {
        const many = Array.from(
            { length: NOTIFICATION_STORE_LIMIT + 5 },
            (_, i) =>
                n(`id${i}`, `2026-01-01T00:00:${String(i).padStart(2, "0")}Z`),
        );
        expect(mergeNotifications([], many)).toHaveLength(
            NOTIFICATION_STORE_LIMIT,
        );
        expect(mergeNotifications([], many, 2)).toHaveLength(2);
    });

    it("keeps equal timestamps stable", () => {
        const merged = mergeNotifications(
            [],
            [n("a", "2026-01-01T00:00:00Z"), n("b", "2026-01-01T00:00:00Z")],
        );
        expect(merged).toHaveLength(2);
    });
});

describe("createNotificationStore", () => {
    const seed = () => ({
        userId: "u1",
        notifications: [
            n("a", "2026-01-02T00:00:00Z", { workspaceId: "w1" }),
            n("b", "2026-01-01T00:00:00Z", { workspaceId: "w2" }),
        ],
        unreadCount: 2,
        unreadByWorkspace: { w1: 1, w2: 1 },
    });

    it("starts connecting, seeded and sorted", () => {
        const store = createNotificationStore(seed());
        expect(store.getState().status).toBe("connecting");
        expect(store.getState().unreadCount).toBe(2);
        expect(store.getState().notifications.map((x) => x.id)).toEqual([
            "a",
            "b",
        ]);
    });

    it("receive adds a new notification and counts it unread once", () => {
        const store = createNotificationStore(seed());
        const incoming = n("c", "2026-01-03T00:00:00Z");

        store.getState().receive(incoming);
        store.getState().receive(incoming);

        expect(store.getState().notifications[0]?.id).toBe("c");
        expect(store.getState().notifications).toHaveLength(3);
        expect(store.getState().unreadCount).toBe(3);
    });

    it("receive does not count an already-read notification", () => {
        const store = createNotificationStore(seed());
        store
            .getState()
            .receive(n("c", "2026-01-03T00:00:00Z", { readAt: "2026-01-03" }));
        expect(store.getState().unreadCount).toBe(2);
    });

    it("mergeFromServer adopts server rows, keeps stream rows, optionally the total", () => {
        const store = createNotificationStore(seed());
        store.getState().receive(n("stream", "2026-01-05T00:00:00Z"));

        store
            .getState()
            .mergeFromServer([n("a", "2026-01-02T00:00:00Z", { readAt: "r" })]);
        expect(store.getState().unreadCount).toBe(3);
        expect(store.getState().notifications.map((x) => x.id)).toContain(
            "stream",
        );

        store.getState().mergeFromServer([], unread(9));
        expect(store.getState().unreadCount).toBe(9);
    });

    it("setStatus updates the stream status", () => {
        const store = createNotificationStore(seed());
        store.getState().setStatus("live");
        expect(store.getState().status).toBe("live");
    });

    describe("markRead", () => {
        it("optimistically marks read, decrements, then adopts the server total", async () => {
            markOne.mockResolvedValue({
                success: true,
                data: unread(7),
            });
            const store = createNotificationStore(seed());

            const pending = store.getState().markRead("a");
            expect(
                store.getState().notifications.find((x) => x.id === "a")
                    ?.readAt,
            ).not.toBeNull();
            expect(store.getState().unreadCount).toBe(1);

            await pending;
            expect(markOne).toHaveBeenCalledWith({
                notificationId: "a",
                userId: "u1",
            });
            expect(store.getState().unreadCount).toBe(7);
        });

        it("does nothing server-side for an already-read row", async () => {
            const store = createNotificationStore({
                userId: "u1",
                notifications: [
                    n("a", "2026-01-01T00:00:00Z", { readAt: "r" }),
                ],
                ...unread(0),
            });
            await store.getState().markRead("a");
            expect(markOne).not.toHaveBeenCalled();
            expect(store.getState().unreadCount).toBe(0);
        });

        it("never lets the count go negative and keeps the guess on failure", async () => {
            markOne.mockResolvedValue({ success: false, error: "nope" });
            const store = createNotificationStore({
                userId: "u1",
                notifications: [n("a", "2026-01-01T00:00:00Z")],
                ...unread(0),
            });
            await store.getState().markRead("a");
            expect(store.getState().unreadCount).toBe(0);
        });
    });

    describe("markAllRead", () => {
        it("clears everything and zeroes the total", async () => {
            markAll.mockResolvedValue({
                success: true,
                data: unread(0),
            });
            const store = createNotificationStore(seed());

            await store.getState().markAllRead();

            expect(markAll).toHaveBeenCalledWith({ userId: "u1" });
            expect(
                store.getState().notifications.every((x) => x.readAt !== null),
            ).toBe(true);
            expect(store.getState().unreadCount).toBe(0);
        });

        it("clears one workspace and leaves the others unread", async () => {
            markAll.mockResolvedValue({
                success: true,
                data: unread(1),
            });
            const store = createNotificationStore(seed());

            const pending = store.getState().markAllRead("w1");
            expect(store.getState().unreadCount).toBe(1);
            const byId = Object.fromEntries(
                store.getState().notifications.map((x) => [x.id, x.readAt]),
            );
            expect(byId.a).not.toBeNull();
            expect(byId.b).toBeNull();

            await pending;
            expect(markAll).toHaveBeenCalledWith({
                workspaceId: "w1",
                userId: "u1",
            });
        });

        it("keeps the optimistic total when the server refuses", async () => {
            markAll.mockResolvedValue({ success: false, error: "x" });
            const store = createNotificationStore(seed());
            await store.getState().markAllRead();
            expect(store.getState().unreadCount).toBe(0);
        });
    });
});

describe("a server list older than a read", () => {
    const row = (readAt: string | null = null) =>
        n("a", "2026-01-01T00:00:00Z", { readAt });
    const stale = {
        notifications: [row(), n("b", "2026-01-01T00:00:01Z")],
        asOf: "2026-01-01T00:01:00Z",
        complete: true,
    };
    const seeded = () =>
        createNotificationStore({
            userId: "u1",
            notifications: stale.notifications,
            ...unread(2),
        });
    const readRows = (store: ReturnType<typeof seeded>) =>
        store
            .getState()
            .notifications.filter((item) => item.readAt)
            .map((item) => item.id);

    it("does not turn it unread again, during or after the request", async () => {
        const store = seeded();
        markOne.mockImplementation(async () => {
            store.getState().reconcileFromServer(stale, unread(2));
            return { success: true, data: unread(1) };
        });
        await store.getState().markRead("a");
        expect(readRows(store)).toEqual(["a"]);
        expect(store.getState().unreadCount).toBe(1);

        store.getState().reconcileFromServer(stale, unread(2));
        store.getState().mergeFromServer(stale.notifications, unread(2));
        expect(readRows(store)).toEqual(["a"]);
        expect(store.getState().unreadCount).toBe(1);
    });

    it("does not undo mark all read", async () => {
        const store = seeded();
        markAll.mockResolvedValue({ success: true, data: unread(0) });
        await store.getState().markAllRead();
        store.getState().reconcileFromServer(stale, unread(2));
        expect(readRows(store)).toEqual(["b", "a"]);
        expect(store.getState().unreadCount).toBe(0);
    });

    it("wins when the server had refused the read", async () => {
        const store = seeded();
        markOne.mockResolvedValue({ success: false, error: "no" });
        await store.getState().markRead("a");
        store.getState().reconcileFromServer(stale, unread(2));
        expect(readRows(store)).toEqual([]);
        expect(store.getState().unreadCount).toBe(2);
    });
});

describe("a mark whose request fails", () => {
    const rows = [
        n("a", "2026-01-02T00:00:00Z"),
        n("b", "2026-01-01T00:00:00Z", { workspaceId: "w2" }),
    ];
    // More is unread than the store holds.
    const counts = { unreadCount: 7, unreadByWorkspace: { w1: 5, w2: 2 } };
    const seeded = () =>
        createNotificationStore({
            userId: "u1",
            notifications: rows,
            ...counts,
        });
    type Store = ReturnType<typeof seeded>;
    const shown = (store: Store) => {
        const { notifications, unreadCount, unreadByWorkspace } =
            store.getState();
        return {
            unreadIds: notifications.filter((x) => !x.readAt).map((x) => x.id),
            unreadCount,
            unreadByWorkspace,
        };
    };
    const lost = (meanwhile: () => void) => async () => {
        meanwhile();
        throw new TypeError("Failed to fetch");
    };
    const marks: [string, (store: Store) => Promise<void>][] = [
        ["one", (store) => store.getState().markRead("a")],
        ["a workspace", (store) => store.getState().markAllRead("w1")],
        ["everything", (store) => store.getState().markAllRead()],
    ];
    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    const failWith = (meanwhile: () => void) => {
        markOne.mockImplementation(lost(meanwhile));
        markAll.mockImplementation(lost(meanwhile));
    };

    it.each(marks)("is undone: %s", async (_name, mark) => {
        failWith(() => {});
        const store = seeded();
        const pending = mark(store);
        expect(shown(store).unreadIds).not.toContain("a");
        await expect(pending).resolves.toBeUndefined();
        expect(shown(store)).toEqual({ unreadIds: ["a", "b"], ...counts });
    });

    it.each(marks)("keeps one that arrived since: %s", async (_name, mark) => {
        const store = seeded();
        failWith(() =>
            store.getState().receive(n("new", "2026-01-03T00:00:00Z")),
        );
        await mark(store);
        expect(shown(store)).toEqual({
            unreadIds: ["new", "a", "b"],
            unreadCount: 8,
            unreadByWorkspace: { w1: 6, w2: 2 },
        });
    });

    it.each(marks)("leaves a newer inbox alone: %s", async (_name, mark) => {
        const store = seeded();
        // The server had handled the mark of "a"; only its answer was lost.
        const newer = { unreadCount: 5, unreadByWorkspace: { w1: 3, w2: 2 } };
        failWith(() =>
            store.getState().reconcileFromServer(
                {
                    notifications: [
                        { ...rows[0], readAt: "2026-01-04T00:00:00Z" },
                        rows[1],
                    ],
                    asOf: "2026-01-05T00:00:00Z",
                    complete: false,
                },
                newer,
            ),
        );
        await mark(store);
        expect(shown(store)).toEqual({ unreadIds: ["b"], ...newer });
    });

    it.each(["first", "last"])(
        "does not outlast mark all read when it fails %s",
        async (when) => {
            const store = seeded();
            let failOne = () => {};
            markOne.mockImplementation(
                () =>
                    new Promise((_resolve, reject) => {
                        failOne = () =>
                            reject(new TypeError("Failed to fetch"));
                    }),
            );
            let answerAll = () => {};
            markAll.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        answerAll = () =>
                            resolve({ success: true, data: unread(1) });
                    }),
            );
            const one = store.getState().markRead("a");
            const all = store.getState().markAllRead();
            store.getState().receive(n("new", "2026-01-03T00:00:00Z"));
            if (when === "first") {
                failOne();
                await one;
                answerAll();
                await all;
            } else {
                answerAll();
                await all;
                failOne();
                await one;
            }
            expect(shown(store)).toEqual({ unreadIds: ["new"], ...unread(1) });
        },
    );

    it.each(marks)("is undone when the server failed: %s", async (_n, mark) => {
        const answer = {
            success: false,
            error: "Failed",
            code: "failed",
        } as const;
        markOne.mockResolvedValue(answer);
        markAll.mockResolvedValue(answer);
        const store = seeded();
        await mark(store);
        expect(shown(store)).toEqual({ unreadIds: ["a", "b"], ...counts });
    });

    it("can be tried again", async () => {
        const store = seeded();
        failWith(() => {});
        await store.getState().markRead("a");
        markOne.mockResolvedValue({ success: true, data: unread(4) });
        await store.getState().markRead("a");
        expect(shown(store)).toEqual({ unreadIds: ["b"], ...unread(4) });
    });
});

describe("notificationSignature", () => {
    it("changes with the total, ids and read state", () => {
        const base = [n("a", "2026-01-01T00:00:00Z")];
        const sig = notificationSignature(base, 1);
        expect(notificationSignature(base, 2)).not.toBe(sig);
        expect(
            notificationSignature(
                [n("a", "2026-01-01T00:00:00Z", { readAt: "r" })],
                1,
            ),
        ).not.toBe(sig);
        expect(notificationSignature([...base], 1)).toBe(sig);
    });
});

describe("NotificationStoreProvider", () => {
    const first = [n("a", "2026-01-02T00:00:00Z")];

    function wrapperFor(initial: typeof first, unread: number) {
        return function Wrapper({ children }: { children: ReactNode }) {
            return (
                <NotificationStoreProvider
                    userId="u1"
                    initialNotifications={initial}
                    initialUnreadCount={unread}
                    initialUnreadByWorkspace={{ w1: unread }}
                >
                    {children}
                </NotificationStoreProvider>
            );
        };
    }

    it("exposes a selector hook over the seeded store", () => {
        const { result } = renderHook(
            () => useNotificationStore((s) => s.unreadCount),
            { wrapper: wrapperFor(first, 4) },
        );
        expect(result.current).toBe(4);
    });

    it("re-seeds only when the server sends something different", () => {
        function Probe() {
            const api = useNotificationStoreApi();
            const count = useNotificationStore((s) => s.unreadCount);
            return (
                <button onClick={() => api.setState({ unreadCount: 99 })}>
                    {count}
                </button>
            );
        }
        const tree = (items: typeof first, unread: number) => (
            <NotificationStoreProvider
                userId="u1"
                initialNotifications={items}
                initialUnreadCount={unread}
                initialUnreadByWorkspace={{ w1: unread }}
            >
                <Probe />
            </NotificationStoreProvider>
        );

        const { rerender } = render(tree(first, 1));
        act(() => screen.getByRole("button").click());
        expect(screen.getByRole("button")).toHaveTextContent("99");

        // Same content, new array identity: the optimistic value survives.
        rerender(tree([...first], 1));
        expect(screen.getByRole("button")).toHaveTextContent("99");

        // The server really changed: adopt its total.
        rerender(tree(first, 5));
        expect(screen.getByRole("button")).toHaveTextContent("5");
    });

    it("ignores an inbox rendered for someone who logged in later", () => {
        const seen = jest.fn();
        function Probe() {
            const { userId, unreadCount, notifications } = useNotificationStore(
                (s) => s,
            );
            seen({ userId, unreadCount, ids: notifications.map((x) => x.id) });
            return null;
        }
        const tree = (userId: string | null, id: string, unread: number) => (
            <NotificationStoreProvider
                userId={userId}
                initialNotifications={[n(id, "2026-01-02T00:00:00Z")]}
                initialUnreadCount={unread}
                initialUnreadByWorkspace={{ w1: unread }}
                inboxAsOf="2026-01-03T00:00:00Z"
                inboxComplete
            >
                <Probe />
            </NotificationStoreProvider>
        );
        const { rerender } = render(tree("u1", "mine", 1));
        const mine = { userId: "u1", unreadCount: 1, ids: ["mine"] };
        rerender(tree("u2", "theirs", 7));
        expect(seen).toHaveBeenLastCalledWith(mine);
        rerender(tree(null, "none", 0));
        expect(seen).toHaveBeenLastCalledWith(mine);
        // The first person again.
        rerender(tree("u1", "newer", 2));
        expect(seen).toHaveBeenLastCalledWith({
            userId: "u1",
            unreadCount: 2,
            ids: ["newer"],
        });
    });

    it("belongs to the first person who signs in on a page opened signed out", () => {
        const tree = (userId: string | null) => (
            <NotificationStoreProvider
                userId={userId}
                initialNotifications={[]}
                initialUnreadCount={0}
                initialUnreadByWorkspace={{ w1: 0 }}
            >
                <Probe />
            </NotificationStoreProvider>
        );
        function Probe() {
            return <p>{useNotificationStore((s) => s.userId) ?? "nobody"}</p>;
        }
        const { rerender } = render(tree(null));
        expect(screen.getByText("nobody")).toBeInTheDocument();
        rerender(tree("u1"));
        expect(screen.getByText("u1")).toBeInTheDocument();
        rerender(tree("u2"));
        expect(screen.getByText("u1")).toBeInTheDocument();
    });

    it("throws a clear error outside the provider", () => {
        const spy = jest.spyOn(console, "error").mockImplementation(() => {});
        expect(() =>
            renderHook(() => useNotificationStore((s) => s.status)),
        ).toThrow("useNotificationStore must be used within");
        spy.mockRestore();
    });
});

describe("reconcileNotifications", () => {
    const asOf = "2026-01-10T00:00:00Z";

    it("drops a held row the server no longer has inside its window", () => {
        const current = [
            n("kept", "2026-01-05T00:00:00Z"),
            n("deleted", "2026-01-04T00:00:00Z"),
            n("oldest", "2026-01-02T00:00:00Z"),
        ];
        const result = reconcileNotifications(current, {
            notifications: [
                n("kept", "2026-01-05T00:00:00Z"),
                n("oldest", "2026-01-02T00:00:00Z"),
            ],
            asOf,
            complete: false,
        });
        expect(result.map((item) => item.id)).toEqual(["kept", "oldest"]);
    });

    it("keeps a row tied with the snapshot's oldest: the limit may have cut it", () => {
        const result = reconcileNotifications(
            [n("tied", "2026-01-02T00:00:00Z"), n("a", "2026-01-05T00:00:00Z")],
            {
                notifications: [
                    n("a", "2026-01-05T00:00:00Z"),
                    n("oldest", "2026-01-02T00:00:00Z"),
                ],
                asOf,
                complete: false,
            },
        );
        expect(result.map((item) => item.id)).toContain("tied");
    });

    it("keeps a row stamped just before the read: it may not have committed", () => {
        const result = reconcileNotifications(
            [n("racing", "2026-01-09T23:59:58Z")],
            { notifications: [], asOf, complete: true },
        );
        expect(result.map((item) => item.id)).toEqual(["racing"]);
    });

    it("keeps rows newer than the read: they came over the stream", () => {
        const result = reconcileNotifications(
            [
                n("streamed", "2026-01-10T00:00:05Z"),
                n("a", "2026-01-05T00:00:00Z"),
            ],
            {
                notifications: [n("a", "2026-01-05T00:00:00Z")],
                asOf,
                complete: true,
            },
        );
        expect(result.map((item) => item.id)).toEqual(["streamed", "a"]);
    });

    it("keeps rows older than an incomplete snapshot's window", () => {
        const result = reconcileNotifications(
            [n("history", "2025-12-01T00:00:00Z")],
            {
                notifications: [n("a", "2026-01-05T00:00:00Z")],
                asOf,
                complete: false,
            },
        );
        expect(result.map((item) => item.id)).toEqual(["a", "history"]);
    });

    it("drops everything the server lacks when its inbox is complete", () => {
        const result = reconcileNotifications(
            [
                n("gone", "2025-12-01T00:00:00Z"),
                n("gone2", "2026-01-09T00:00:00Z"),
            ],
            { notifications: [], asOf, complete: true },
        );
        expect(result).toEqual([]);
    });

    it("keeps everything when an incomplete snapshot is empty", () => {
        const result = reconcileNotifications(
            [n("a", "2026-01-05T00:00:00Z")],
            { notifications: [], asOf, complete: false },
        );
        expect(result.map((item) => item.id)).toEqual(["a"]);
    });

    it("lets the server's copy of a row win", () => {
        const result = reconcileNotifications(
            [n("a", "2026-01-05T00:00:00Z", { readAt: null })],
            {
                notifications: [
                    n("a", "2026-01-05T00:00:00Z", {
                        readAt: "2026-01-06T00:00:00Z",
                    }),
                ],
                asOf,
                complete: true,
            },
        );
        expect(result[0]?.readAt).toBe("2026-01-06T00:00:00Z");
    });
});

describe("NotificationStoreProvider reconciliation", () => {
    it("removes a row the server deleted when the inbox is re-rendered", () => {
        const first = [
            n("a", "2026-01-05T00:00:00Z"),
            n("b", "2026-01-04T00:00:00Z"),
        ];
        let api: ReturnType<typeof useNotificationStoreApi> | null = null;
        function Grab() {
            api = useNotificationStoreApi();
            return null;
        }
        const { rerender } = render(
            <NotificationStoreProvider
                userId="u1"
                initialNotifications={first}
                initialUnreadCount={2}
                initialUnreadByWorkspace={{ w1: 2 }}
                inboxAsOf="2026-01-10T00:00:00Z"
                inboxComplete
            >
                <Grab />
            </NotificationStoreProvider>,
        );
        rerender(
            <NotificationStoreProvider
                userId="u1"
                initialNotifications={[first[0]!]}
                initialUnreadCount={1}
                initialUnreadByWorkspace={{ w1: 1 }}
                inboxAsOf="2026-01-10T00:01:00Z"
                inboxComplete
            >
                <Grab />
            </NotificationStoreProvider>,
        );
        const state = api!.getState();
        expect(state.notifications.map((item) => item.id)).toEqual(["a"]);
        expect(state.unreadCount).toBe(1);
    });
});
