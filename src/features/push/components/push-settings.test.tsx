/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { reportCallFailure } from "@/lib/report-error";
import {
    checkPushSubscriptionAction,
    subscribeToPushAction,
    unsubscribeFromPushAction,
} from "@/features/push/actions/push-subscription";
import { PushSettings } from "@/features/push/components/push-settings";
import {
    installPushBrowser,
    makeBrowserSubscription,
    removePushBrowser,
} from "@/test/mock-push-browser";

jest.mock("@/features/push/actions/push-subscription", () => ({
    checkPushSubscriptionAction: jest.fn(),
    subscribeToPushAction: jest.fn(),
    unsubscribeFromPushAction: jest.fn(),
}));

jest.mock("@/lib/report-error", () => ({ reportCallFailure: jest.fn() }));

let browser: ReturnType<typeof installPushBrowser>;

beforeEach(() => {
    browser = installPushBrowser();
    jest.mocked(subscribeToPushAction).mockResolvedValue({ success: true });
    jest.mocked(unsubscribeFromPushAction).mockResolvedValue({ success: true });
});
afterEach(() => {
    removePushBrowser();
});

const turnOn = () => screen.findByRole("button", { name: "Turn on" });

it("explains a server without keys", async () => {
    render(<PushSettings publicKey={null} />);
    expect(await screen.findByText(/not configured/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
});

it("explains a browser without push", async () => {
    removePushBrowser();
    render(<PushSettings publicKey="AQID" />);
    expect(await screen.findByText(/cannot show push/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
});

it("explains a blocked permission", async () => {
    browser.notification.permission = "denied";
    render(<PushSettings publicKey="AQID" />);
    expect(await screen.findByText(/are blocked/)).toBeInTheDocument();
});

it("asks for permission only on the click, then turns on and off", async () => {
    const user = userEvent.setup();
    render(<PushSettings publicKey="AQID" />);
    const button = await turnOn();
    expect(browser.notification.requestPermission).not.toHaveBeenCalled();

    await user.click(button);
    expect(browser.notification.requestPermission).toHaveBeenCalledTimes(1);
    const off = await screen.findByRole("button", { name: "Turn off" });

    const current = makeBrowserSubscription();
    browser.getSubscription.mockResolvedValue(current);
    await user.click(off);
    expect(await turnOn()).toBeEnabled();
    expect(current.unsubscribe).toHaveBeenCalled();
});

it("shows the permission being refused or dismissed", async () => {
    const user = userEvent.setup();
    render(<PushSettings publicKey="AQID" />);

    browser.notification.requestPermission.mockResolvedValueOnce("default");
    await user.click(await turnOn());
    await waitFor(async () => expect(await turnOn()).toBeEnabled());
    expect(browser.subscribe).not.toHaveBeenCalled();

    browser.notification.requestPermission.mockResolvedValueOnce("denied");
    await user.click(await turnOn());
    expect(await screen.findByText(/are blocked/)).toBeInTheDocument();
});

it("shows a failure and stays off", async () => {
    const user = userEvent.setup();
    jest.mocked(subscribeToPushAction).mockResolvedValue({
        success: false,
        error: "Server said no",
    });
    render(<PushSettings publicKey="AQID" />);
    await user.click(await turnOn());
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Server said no",
    );

    browser.subscribe.mockRejectedValue(new Error("push service down"));
    await user.click(await turnOn());
    expect(await screen.findByRole("alert")).toHaveTextContent(
        /could not be turned on/,
    );
    expect(reportCallFailure).toHaveBeenCalledTimes(1);
});

it.each(["NotAllowedError", "AbortError"])(
    "does not report a browser that answers %s",
    async (name) => {
        const user = userEvent.setup();
        browser.subscribe.mockRejectedValue(new DOMException("no", name));
        render(<PushSettings publicKey="AQID" />);
        await user.click(await turnOn());
        expect(await screen.findByRole("alert")).toBeInTheDocument();
        expect(reportCallFailure).not.toHaveBeenCalled();
    },
);

it("reports a failure to turn off", async () => {
    const user = userEvent.setup();
    const current = makeBrowserSubscription();
    current.unsubscribe.mockRejectedValue(new Error("broken"));
    browser.getSubscription.mockResolvedValue(current);
    jest.mocked(checkPushSubscriptionAction).mockResolvedValue({
        success: true,
        data: { owned: true },
    });
    render(<PushSettings publicKey="AQID" />);
    await user.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reportCallFailure).toHaveBeenCalledTimes(1);
});

it("turns off a subscription made for a previous server key, and says so", async () => {
    const stale = makeBrowserSubscription([9, 9, 9]);
    browser.getSubscription.mockResolvedValue(stale);
    jest.mocked(checkPushSubscriptionAction).mockResolvedValue({
        success: true,
        data: { owned: true },
    });
    render(<PushSettings publicKey="AQID" />);

    expect(await screen.findByText(/Turn them on again/)).toBeInTheDocument();
    expect(await turnOn()).toBeEnabled();
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(unsubscribeFromPushAction).toHaveBeenCalledWith({
        endpoint: stale.endpoint,
    });
});

it("stays on with the current key", async () => {
    browser.getSubscription.mockResolvedValue(makeBrowserSubscription());
    jest.mocked(checkPushSubscriptionAction).mockResolvedValue({
        success: true,
        data: { owned: true },
    });
    render(<PushSettings publicKey="AQID" />);
    expect(
        await screen.findByRole("button", { name: "Turn off" }),
    ).toBeEnabled();
});

it("reports when the device could not be checked", async () => {
    browser.getSubscription.mockResolvedValue(makeBrowserSubscription());
    jest.mocked(checkPushSubscriptionAction).mockResolvedValue({
        success: false,
    });
    render(<PushSettings publicKey="AQID" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
        /could not be checked/,
    );
});
