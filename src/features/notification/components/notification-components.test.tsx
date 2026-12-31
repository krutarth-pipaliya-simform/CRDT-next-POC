/**
 * @jest-environment jsdom
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { TeamActivityFeed } from "@/features/activity/components/team-activity-feed";
import type { ActivityPayload } from "@/features/activity/types";
import { markAllNotificationsReadAction } from "@/features/notification/actions/mark-all-notifications-read";
import { markNotificationReadAction } from "@/features/notification/actions/mark-notification-read";
import { ActivityFeed } from "@/features/notification/components/activity-feed";
import { NotificationBell } from "@/features/notification/components/notification-bell";
import { NotificationStoreProvider } from "@/features/notification/stores/notification-store-provider";
import type { NotificationPayload } from "@/features/notification/types";
import { useShellUiStore } from "@/stores/shell-ui-store";
import { makeNotificationPayload } from "@/test/factories";
import { emit, otherUser, setStatus } from "@/test/fake-live-stream";

let params: Record<string, string> = {};
jest.mock("next/navigation", () => ({
    useParams: () => params,
    useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("sonner", () => ({
    toast: Object.assign(jest.fn(), { dismiss: jest.fn() }),
}));
jest.mock("@/lib/live-stream", () =>
    jest.requireActual("@/test/fake-live-stream"),
);
jest.mock("@/features/push/lib/push-client", () => ({
    reconcilePushSubscription: async () => {},
}));
jest.mock("@/features/notification/actions/mark-notification-read", () => ({
    markNotificationReadAction: jest.fn(),
}));
jest.mock(
    "@/features/notification/actions/mark-all-notifications-read",
    () => ({ markAllNotificationsReadAction: jest.fn() }),
);

const answer = (elsewhere: number) => ({
    success: true as const,
    data: {
        unreadCount: elsewhere,
        unreadByWorkspace: { w2: elsewhere },
    },
});

beforeEach(() => {
    params = {};
    useShellUiStore.setState({ openPanel: null });
    jest.mocked(markNotificationReadAction).mockResolvedValue(answer(0));
    jest.mocked(markAllNotificationsReadAction).mockResolvedValue(answer(0));
});

function withInbox(
    children: React.ReactNode,
    notifications: NotificationPayload[],
    unread = notifications.length,
    unreadByWorkspace: Record<string, number> = {},
) {
    return render(
        <NotificationStoreProvider
            userId="u1"
            initialNotifications={notifications}
            initialUnreadCount={unread}
            initialUnreadByWorkspace={unreadByWorkspace}
        >
            {children}
        </NotificationStoreProvider>,
    );
}

describe("NotificationBell", () => {
    const bell = () => screen.getByTestId("notification-bell");

    it("counts what is unread, and says when there is nothing", async () => {
        withInbox(<NotificationBell />, []);
        expect(bell()).toHaveAccessibleName("Notifications");
        await userEvent.click(bell());
        expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
        await userEvent.keyboard("{Escape}");
        expect(screen.queryByTestId("notification-dropdown")).toBeNull();
    });

    it("gives focus back to the bell when Escape closes it", async () => {
        withInbox(<NotificationBell />, [makeNotificationPayload()]);
        await userEvent.click(bell());
        await userEvent.tab();
        expect(bell()).not.toHaveFocus();
        await userEvent.keyboard("{Escape}");
        expect(screen.queryByTestId("notification-dropdown")).toBeNull();
        expect(bell()).toHaveFocus();
    });

    it("marks one read when it is opened, and closes", async () => {
        withInbox(
            <NotificationBell />,
            [
                makeNotificationPayload({ id: "n1", title: "One" }),
                makeNotificationPayload({ id: "n2", title: "Two" }),
            ],
            12,
        );
        expect(bell()).toHaveAccessibleName("Notifications, 12 unread");
        expect(bell()).toHaveTextContent("9+");
        await userEvent.click(bell());
        await userEvent.click(screen.getByRole("button", { name: /^Two/ }));
        expect(markNotificationReadAction).toHaveBeenCalledWith({
            notificationId: "n2",
            userId: "u1",
        });
        expect(screen.queryByTestId("notification-dropdown")).toBeNull();
    });

    it("marks all of them read", async () => {
        withInbox(<NotificationBell />, [makeNotificationPayload()]);
        await userEvent.click(bell());
        await userEvent.click(
            screen.getByRole("button", { name: "Mark all read" }),
        );
        expect(markAllNotificationsReadAction).toHaveBeenCalledWith(
            expect.objectContaining({ userId: "u1" }),
        );
        expect(bell()).toHaveAccessibleName("Notifications");
    });

    it.each([
        [{}, "/w2/activity"],
        [{ workspaceId: "w1" }, "/w1/activity"],
    ])("leads to the open workspace's activity (%j)", async (open, href) => {
        params = open as Record<string, string>;
        withInbox(<NotificationBell />, [
            makeNotificationPayload({ workspaceId: "w2" }),
        ]);
        await userEvent.click(bell());
        expect(
            screen.getByRole("link", { name: "View all activity" }),
        ).toHaveAttribute("href", href);
    });

    it("shows a new one as it arrives, unless the person asked for quiet", () => {
        const arrive = (id: string) =>
            act(() =>
                emit(
                    "notification",
                    makeNotificationPayload({ id, title: "Assigned" }),
                ),
            );
        const { unmount } = withInbox(<NotificationBell />, []);
        arrive("n1");
        expect(toast).toHaveBeenCalledWith("Assigned", expect.anything());
        expect(bell()).toHaveAccessibleName("Notifications, 1 unread");
        unmount();

        jest.mocked(toast).mockClear();
        withInbox(<NotificationBell muted />, []);
        arrive("n2");
        expect(toast).not.toHaveBeenCalled();
        expect(bell()).toHaveAccessibleName("Notifications, 1 unread");
    });

    it("says when someone else is logged in, until the page is left", () => {
        const { unmount } = withInbox(<NotificationBell />, []);
        act(() => otherUser());
        expect(toast).toHaveBeenCalledWith(
            expect.stringContaining("Someone else is logged in"),
            expect.objectContaining({ duration: Infinity }),
        );
        unmount();
        expect(toast.dismiss).toHaveBeenCalledWith(
            jest.mocked(toast).mock.calls[0][1]?.id,
        );
    });
});

describe("ActivityFeed", () => {
    const here = makeNotificationPayload({ id: "n1", title: "Here" });
    const elsewhere = makeNotificationPayload({
        id: "n2",
        title: "Elsewhere",
        workspaceId: "w2",
    });

    it("never says all is read above an unread row", () => {
        withInbox(
            <ActivityFeed workspaceId="w1" initialActivity={[here]} />,
            [],
        );
        expect(
            screen.getByRole("heading", { name: "1 unread" }),
        ).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Mark all read" }),
        ).toBeInTheDocument();
    });

    it("shows this workspace only, and counts the rest", async () => {
        withInbox(
            <ActivityFeed workspaceId="w1" initialActivity={[here]} />,
            [here, elsewhere],
            2,
            { w1: 1, w2: 1 },
        );
        expect(screen.getByText("Here")).toBeInTheDocument();
        expect(screen.queryByText("Elsewhere")).toBeNull();
        expect(
            screen.getByRole("heading", { name: "1 unread" }),
        ).toBeInTheDocument();
        expect(screen.getByText(/1 unread in other/)).toBeInTheDocument();

        jest.mocked(markAllNotificationsReadAction).mockResolvedValue(
            answer(1),
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Mark all read" }),
        );
        expect(markAllNotificationsReadAction).toHaveBeenCalledWith(
            expect.objectContaining({ workspaceId: "w1" }),
        );
        expect(
            await screen.findByRole("heading", { name: "All caught up" }),
        ).toBeInTheDocument();
        expect(screen.getByText(/1 unread in other/)).toBeInTheDocument();
    });

    it("counts what is unread beyond the loaded page, and keeps count", async () => {
        const rows = Array.from({ length: 50 }, (_, i) =>
            makeNotificationPayload({ id: `r${i}`, title: `Row ${i}.` }),
        );
        withInbox(
            <>
                <NotificationBell />
                <ActivityFeed workspaceId="w1" initialActivity={rows} />
            </>,
            rows.slice(0, 12),
            60,
            { w1: 60 },
        );
        const unread = (count: number) =>
            screen.findByRole("heading", { name: `${count} unread` });
        await unread(60);
        expect(screen.queryByText(/unread in other/)).toBeNull();

        act(() => {
            emit("notification", makeNotificationPayload({ id: "new" }));
            emit("notification", elsewhere);
        });
        await unread(61);
        expect(screen.getByText(/^1 unread in other/)).toBeInTheDocument();

        jest.mocked(markNotificationReadAction).mockResolvedValue({
            success: true,
            data: { unreadCount: 61, unreadByWorkspace: { w1: 60, w2: 1 } },
        });
        await userEvent.click(screen.getByRole("button", { name: /Row 3\./ }));
        await unread(60);
        expect(screen.getByText(/^1 unread in other/)).toBeInTheDocument();
    });

    it("says what will show up here when it is empty", () => {
        withInbox(<ActivityFeed workspaceId="w1" initialActivity={[]} />, [
            elsewhere,
        ]);
        expect(screen.queryByText("Elsewhere")).toBeNull();
        expect(screen.getByText(/it lands here/)).toBeInTheDocument();
    });
});

describe("TeamActivityFeed", () => {
    const event = (overrides: Partial<ActivityPayload>): ActivityPayload => ({
        id: "e1",
        kind: "DOCUMENT_CREATED",
        workspaceId: "w1",
        subject: "Launch plan",
        detail: null,
        href: "/w1/documents/d1",
        createdAt: "2026-01-01T00:00:00.000Z",
        actor: { id: "u2", name: "Ben", image: null },
        ...overrides,
    });

    it("puts new events first, and links to what they are about", () => {
        render(
            <TeamActivityFeed
                workspaceId="w1"
                initialEvents={[event({})]}
                asOf="2026-01-02T00:00:00.000Z"
            />,
        );
        act(() => {
            setStatus("live");
            emit(
                "activity",
                event({
                    id: "e2",
                    href: null,
                    actor: null,
                    subject: "Race notes",
                    createdAt: "2026-01-02T00:00:00.000Z",
                }),
            );
        });
        const feed = within(screen.getByTestId("team-activity"));
        const rows = feed.getAllByRole("listitem");
        expect(rows[0]).toHaveTextContent("Race notes");
        expect(within(rows[0]).queryByRole("link")).toBeNull();
        expect(rows[1]).toHaveTextContent(/Ben .*Launch plan/);
        expect(within(rows[1]).getByRole("link")).toHaveAttribute(
            "href",
            "/w1/documents/d1",
        );
        expect(feed.getByText("live")).toBeInTheDocument();
    });

    it("says what will show up here when it is empty", () => {
        render(
            <TeamActivityFeed
                workspaceId="w1"
                initialEvents={[]}
                asOf="2026-01-02T00:00:00.000Z"
            />,
        );
        expect(screen.getByText(/as they happen/)).toBeInTheDocument();
    });
});
