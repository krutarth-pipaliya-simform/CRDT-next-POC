/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

import { logoutAction } from "@/features/auth/actions/logout";
import { LogoutForm } from "@/features/auth/components/logout-form";
import {
    installPushBrowser,
    makeBrowserSubscription,
    removePushBrowser,
} from "@/test/mock-push-browser";

jest.mock("@/features/auth/actions/logout", () => ({
    logoutAction: jest.fn(),
}));
jest.mock("@/features/pwa/lib/saved-pages", () => ({
    forgetSavedPages: jest.fn().mockResolvedValue(undefined),
    resumeSavingPages: jest.fn().mockResolvedValue(undefined),
}));
// The real unsubscribeOnSignOut runs; it only shares a module with these.
jest.mock("@/features/push/actions/push-subscription", () => ({}));

const logout = jest.mocked(logoutAction);
let browser: ReturnType<typeof installPushBrowser>;
let current: ReturnType<typeof makeBrowserSubscription>;

beforeEach(() => {
    jest.useFakeTimers();
    browser = installPushBrowser();
    current = makeBrowserSubscription();
    browser.getSubscription.mockResolvedValue(current);
    Object.assign(globalThis, {
        fetch: jest.fn().mockResolvedValue({ status: 204 }),
    });
    logout.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
    removePushBrowser();
    jest.useRealTimers();
});

async function pressLogOut() {
    render(
        <LogoutForm sessionId="s1">
            <button type="submit">Log out</button>
        </LogoutForm>,
    );
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Log out" }));
        await jest.advanceTimersByTimeAsync(0);
    });
}

const wait = (ms: number) =>
    act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });

it("ends the session only once this device is unsubscribed", async () => {
    let finish: (done: boolean) => void = () => {};
    current.unsubscribe.mockReturnValue(
        new Promise((resolve) => {
            finish = resolve;
        }),
    );
    await pressLogOut();
    expect(current.unsubscribe).toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();

    finish(true);
    await wait(0);
    expect(logout).toHaveBeenCalledTimes(1);
});

it("still signs out when unsubscribing fails", async () => {
    current.unsubscribe.mockRejectedValue(new Error("push service down"));
    await pressLogOut();
    expect(logout).toHaveBeenCalledTimes(1);
});

it("still signs out when the browser never answers", async () => {
    browser.getSubscription.mockReturnValue(new Promise(() => {}));
    await pressLogOut();
    expect(logout).not.toHaveBeenCalled();
    await wait(3_000);
    expect(logout).toHaveBeenCalledTimes(1);
});
