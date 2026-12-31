/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

import { logoutAction } from "@/features/auth/actions/logout";
import { LogoutForm } from "@/features/auth/components/logout-form";
import {
    forgetSavedPages,
    resumeSavingPages,
} from "@/features/pwa/lib/saved-pages";
import {
    installPushBrowser,
    makeBrowserSubscription,
    removePushBrowser,
} from "@/test/mock-push-browser";

jest.mock("@/features/auth/actions/logout", () => ({
    logoutAction: jest.fn(),
}));
jest.mock("@/features/pwa/lib/saved-pages", () => ({
    forgetSavedPages: jest.fn(),
    resumeSavingPages: jest.fn(),
}));
// The real unsubscribeOnSignOut runs; it only shares a module with these.
jest.mock("@/features/push/actions/push-subscription", () => ({}));

const logout = jest.mocked(logoutAction);
const forget = jest.mocked(forgetSavedPages);
const resume = jest.mocked(resumeSavingPages);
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
    forget.mockReset().mockResolvedValue(undefined);
    resume.mockReset().mockResolvedValue(undefined);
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

it("ends the session only once the saved pages are forgotten", async () => {
    let finish: () => void = () => {};
    forget.mockReturnValue(
        new Promise((resolve) => {
            finish = resolve;
        }),
    );
    await pressLogOut();
    expect(forget).toHaveBeenCalledWith("s1");
    expect(logout).not.toHaveBeenCalled();

    finish();
    await wait(0);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
});

it("saves pages again when signing out fails", async () => {
    logout.mockRejectedValue(new Error("offline"));
    await pressLogOut();
    expect(forget).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
});
