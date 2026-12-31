import { createStore } from "zustand/vanilla";

/** Chromium's install event; not in TypeScript's DOM types. */
export interface InstallPromptEvent extends Event {
    prompt: () => Promise<unknown>;
}

function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
    return "prompt" in event && typeof event.prompt === "function";
}

export interface InstallState {
    /** The browser's offer to install, kept until the user asks for it. */
    promptEvent: InstallPromptEvent | null;
    /** Shows the browser's dialog. The offer can be used once. */
    install: () => Promise<void>;
}

/** Client-only and the same for every request, so a plain module store. */
export const installStore = createStore<InstallState>()((set, get) => ({
    promptEvent: null,
    install: async () => {
        const { promptEvent } = get();
        if (!promptEvent) return;
        set({ promptEvent: null });
        await promptEvent.prompt();
    },
}));

/** Keeps the browser's offer instead of its own banner. */
export function listenForInstallPrompt(target: Window): () => void {
    const onOffer = (event: Event) => {
        if (!isInstallPromptEvent(event)) return;
        event.preventDefault();
        installStore.setState({ promptEvent: event });
    };
    const onInstalled = () => installStore.setState({ promptEvent: null });
    target.addEventListener("beforeinstallprompt", onOffer);
    target.addEventListener("appinstalled", onInstalled);
    return () => {
        target.removeEventListener("beforeinstallprompt", onOffer);
        target.removeEventListener("appinstalled", onInstalled);
    };
}

// The offer can come before React has hydrated, so listen from the moment
// this module loads rather than from an effect.
if (typeof window !== "undefined") {
    listenForInstallPrompt(window);
}

/**
 * iOS has no install event: Safari installs from its Share menu, so the app
 * can only explain. iPadOS calls itself a Mac but has a touch screen.
 */
export function needsIosInstallHint(target: Window): boolean {
    const { userAgent, maxTouchPoints } = target.navigator;
    const isIos =
        /iphone|ipad|ipod/i.test(userAgent) ||
        (/macintosh/i.test(userAgent) && maxTouchPoints > 1);
    return isIos && !target.matchMedia("(display-mode: standalone)").matches;
}
