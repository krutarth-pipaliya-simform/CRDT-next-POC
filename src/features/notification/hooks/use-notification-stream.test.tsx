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
import { FakeEventSource } from "@/test/fake-event-source";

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
            initialNotifications={[held]}
            initialUnreadCount={1}
        >
            {children}
        </NotificationStoreProvider>
    );
}

function open(onNotification = jest.fn()) {
    const { result } = renderHook(
        () => {
            useNotificationStream({ onNotification });
            return useNotificationStore((state) => state);
        },
        { wrapper },
    );
    return { result, onNotification };
}

const inbox = (notifications = [missed, held], unreadCount = 2) => ({
    notifications,
    unreadCount,
    asOf: "2026-01-01T02:00:00.000Z",
    complete: true,
});

beforeEach(() => {
    jest.useFakeTimers();
    FakeEventSource.instances = [];
    Object.defineProperty(window, "EventSource", {
        configurable: true,
        value: FakeEventSource,
    });
    canReach.mockResolvedValue(true);
});
afterEach(() => jest.useRealTimers());

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

describe("useNotificationStream", () => {
    it("shows what arrived while the stream was down, and refreshes once", async () => {
        const { result, onNotification } = open();
        act(() => FakeEventSource.latest().emit("inbox", inbox([held], 1)));
        await wait(1_000);
        expect(mockRefresh).not.toHaveBeenCalled();

        act(() => FakeEventSource.latest().onerror?.());
        expect(result.current.status).toBe("offline");
        await wait(5_000);
        expect(FakeEventSource.instances).toHaveLength(2);
        act(() => FakeEventSource.latest().emit("inbox", inbox()));

        expect(result.current.notifications.map((n) => n.id)).toEqual([
            "missed",
            "held",
        ]);
        expect(result.current.unreadCount).toBe(2);
        expect(onNotification).not.toHaveBeenCalled();
        await wait(1_000);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it("does not refresh while the server cannot be reached, then does once", async () => {
        canReach.mockResolvedValue(false);
        const { result, onNotification } = open();
        act(() => FakeEventSource.latest().emit("notification", missed));
        await wait(1_000);

        expect(onNotification).toHaveBeenCalledTimes(1);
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
        act(() => FakeEventSource.latest().emit("notification", missed));
        await wait(1_000);

        canReach.mockResolvedValue(true);
        act(() => FakeEventSource.latest().emit("inbox", inbox()));
        await wait(0);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });
});
