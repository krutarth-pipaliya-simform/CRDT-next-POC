/**
 * @jest-environment jsdom
 */
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";

import { useNotificationStream } from "@/features/notification/hooks/use-notification-stream";
import {
    NotificationStoreProvider,
    useNotificationStore,
} from "@/features/notification/stores/notification-store-provider";
import { canReachServer } from "@/lib/can-reach-server";
import { makeNotificationPayload } from "@/test/factories";
import * as live from "@/test/fake-live-stream";

jest.mock("@/lib/live-stream", () =>
    jest.requireActual("@/test/fake-live-stream"),
);
const mockRefresh = jest.fn();
const mockRouter = { refresh: mockRefresh };
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));
jest.mock("@/lib/can-reach-server", () => ({ canReachServer: jest.fn() }));
jest.mock(
    "@/features/notification/actions/mark-all-notifications-read",
    () => ({ markAllNotificationsReadAction: jest.fn() }),
);
jest.mock("@/features/notification/actions/mark-notification-read", () => ({
    markNotificationReadAction: jest.fn(),
}));

const canReach = jest.mocked(canReachServer);
const held = makeNotificationPayload({ id: "held" });
const missed = makeNotificationPayload({
    id: "missed",
    createdAt: "2026-01-01T01:00:00.000Z",
});

function wrapper({ children }: { children: ReactNode }) {
    return (
        <NotificationStoreProvider
            userId="u1"
            initialNotifications={[held]}
            initialUnreadCount={1}
            initialUnreadByWorkspace={{ w1: 1 }}
        >
            {children}
        </NotificationStoreProvider>
    );
}

function open(onNotifications = jest.fn()) {
    const { result } = renderHook(
        () => {
            useNotificationStream({ onNotifications });
            return useNotificationStore((state) => state);
        },
        { wrapper },
    );
    return { result, onNotifications };
}

const inbox = (notifications = [missed, held], unreadCount = 2) => ({
    notifications,
    unreadCount,
    unreadByWorkspace: { w1: unreadCount },
    asOf: "2026-01-01T02:00:00.000Z",
    complete: true,
});

beforeEach(() => {
    jest.useFakeTimers();
    canReach.mockResolvedValue(true);
});
afterEach(() => jest.useRealTimers());

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

describe("useNotificationStream", () => {
    it("shows what arrived while the stream was down, and refreshes once", async () => {
        const { result, onNotifications } = open();
        act(() => live.emit("inbox", inbox([held], 1)));
        await wait(1_000);
        expect(mockRefresh).not.toHaveBeenCalled();

        act(() => live.setStatus("offline"));
        expect(result.current.status).toBe("offline");
        act(() => live.emit("inbox", inbox()));

        expect(result.current.notifications.map((n) => n.id)).toEqual([
            "missed",
            "held",
        ]);
        expect(result.current.unreadCount).toBe(2);
        expect(onNotifications.mock.calls).toEqual([[[missed]]]);
        await wait(1_000);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it("does not refresh while the server cannot be reached, then does once", async () => {
        canReach.mockResolvedValue(false);
        const { result, onNotifications } = open();
        act(() => live.emit("notification", missed));
        await wait(1_000);

        expect(onNotifications.mock.calls).toEqual([[[missed]]]);
        expect(result.current.unreadCount).toBe(2);
        expect(canReach).toHaveBeenCalledTimes(1);
        expect(mockRefresh).not.toHaveBeenCalled();

        canReach.mockResolvedValue(true);
        await wait(5_000);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        await wait(120_000);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it("runs an owed refresh as soon as the stream is back", async () => {
        canReach.mockResolvedValue(false);
        open();
        act(() => live.emit("notification", missed));
        await wait(1_000);

        canReach.mockResolvedValue(true);
        act(() => live.emit("inbox", inbox()));
        await wait(0);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it("does not announce what was read elsewhere or is older than the list", () => {
        const { result, onNotifications } = open();
        const older = makeNotificationPayload({
            id: "older",
            createdAt: "2025-01-01T00:00:00.000Z",
        });
        const read = { ...missed, readAt: "2026-01-01T01:30:00.000Z" };
        act(() => live.emit("inbox", inbox([read, held, older], 1)));
        expect(result.current.notifications).toHaveLength(3);
        expect(onNotifications).not.toHaveBeenCalled();
    });

    it("ignores a duplicate frame", () => {
        const { result, onNotifications } = open();
        act(() => live.emit("notification", missed));
        act(() => live.emit("notification", missed));
        expect(onNotifications).toHaveBeenCalledTimes(1);
        expect(result.current.unreadCount).toBe(2);
    });
});

it("names the page's user, and does not refresh once someone else is logged in", async () => {
    const onOtherUser = jest.fn();
    renderHook(() => useNotificationStream({ onOtherUser }), { wrapper });
    expect(live.userIds()).toEqual(["u1"]);
    act(() => live.emit("notification", missed));
    act(() => live.otherUser());
    expect(onOtherUser).toHaveBeenCalledTimes(1);
    await wait(60_000);
    expect(mockRefresh).not.toHaveBeenCalled();
});
