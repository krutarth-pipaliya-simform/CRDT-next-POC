/**
 * @jest-environment jsdom
 */
import { installStore, needsIosInstallHint } from "./install-store";

function offerInstall(prompt = jest.fn().mockResolvedValue(undefined)) {
    const event = Object.assign(
        new Event("beforeinstallprompt", { cancelable: true }),
        { prompt },
    );
    window.dispatchEvent(event);
    return { event, prompt };
}

function device(
    userAgent: string,
    { maxTouchPoints = 5, standalone = false } = {},
): Window {
    jest.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    Object.defineProperty(navigator, "maxTouchPoints", {
        value: maxTouchPoints,
        configurable: true,
    });
    Object.defineProperty(window, "matchMedia", {
        value: () => ({ matches: standalone }),
        configurable: true,
    });
    return window;
}

describe("the install offer", () => {
    it("replaces the browser's banner and can be used once", async () => {
        const { event, prompt } = offerInstall();
        expect(event.defaultPrevented).toBe(true);

        await installStore.getState().install();
        await installStore.getState().install();
        expect(prompt).toHaveBeenCalledTimes(1);
        expect(installStore.getState().promptEvent).toBeNull();
    });

    it("goes away once the app is installed", () => {
        offerInstall();
        window.dispatchEvent(new Event("appinstalled"));
        expect(installStore.getState().promptEvent).toBeNull();
    });

    it("ignores an event that cannot prompt", () => {
        window.dispatchEvent(new Event("beforeinstallprompt"));
        expect(installStore.getState().promptEvent).toBeNull();
    });
});

describe("needsIosInstallHint", () => {
    const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
    const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";

    it("is for iPhones and iPads that have not installed the app", () => {
        expect(needsIosInstallHint(device(IPHONE))).toBe(true);
        expect(needsIosInstallHint(device(MAC))).toBe(true);
        expect(needsIosInstallHint(device(IPHONE, { standalone: true }))).toBe(
            false,
        );
    });

    it("is not for Macs or Android", () => {
        expect(needsIosInstallHint(device(MAC, { maxTouchPoints: 0 }))).toBe(
            false,
        );
        expect(
            needsIosInstallHint(device("Mozilla/5.0 (Linux; Android 16)")),
        ).toBe(false);
    });
});
