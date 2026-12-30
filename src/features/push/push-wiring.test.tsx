/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { NotificationBell } from "@/features/notification/components/notification-bell";
import { NotificationStoreProvider } from "@/features/notification/stores/notification-store-provider";
import {
    closeShownNotifications,
    reconcilePushSubscription,
} from "@/features/push/lib/push-client";
import { PwaSignedOut } from "@/features/pwa/components/pwa-signed-out";

/**
 * A subscription left by another account's expired session only goes away if
 * these two mounts keep asking about it; neither shows anything when it stops.
 */
jest.mock("@/features/push/lib/push-client", () => ({
    closeShownNotifications: jest.fn().mockResolvedValue(undefined),
    reconcilePushSubscription: jest.fn(),
}));
jest.mock("@/features/pwa/lib/saved-pages", () => ({
    forgetSignedOutPages: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/features/notification/hooks/use-notification-stream", () => ({
    useNotificationStream: jest.fn(),
}));
jest.mock("@/features/notification/actions/mark-notification-read", () => ({}));
jest.mock(
    "@/features/notification/actions/mark-all-notifications-read",
    () => ({}),
);
jest.mock("next/navigation", () => ({
    useParams: () => ({}),
    usePathname: () => "/dashboard",
}));

const reconcile = jest.mocked(reconcilePushSubscription);

// Rejecting is the offline case: neither may break its page over it.
beforeEach(() => {
    reconcile.mockRejectedValue(new Error("offline"));
});

it("the sign-in pages check this device's subscription", async () => {
    render(<PwaSignedOut />);
    // Whether or not push is still on.
    expect(closeShownNotifications).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(1);
});

it("the header bell checks this device's subscription", async () => {
    render(
        <NotificationStoreProvider
            userId="u1"
            initialNotifications={[]}
            initialUnreadCount={0}
            initialUnreadByWorkspace={{}}
        >
            <NotificationBell />
        </NotificationStoreProvider>,
    );
    expect(await screen.findByTestId("notification-bell")).toBeInTheDocument();
    expect(reconcile).toHaveBeenCalledTimes(1);
});
