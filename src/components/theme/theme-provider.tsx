"use client";

import {
    useCallback,
    useLayoutEffect,
    useMemo,
    useSyncExternalStore,
    type ReactNode,
} from "react";
import { createContext } from "react";

import {
    DARK_QUERY,
    DEFAULT_THEME_PREFERENCE,
    THEME_STORAGE_KEY,
    applyTheme,
    isThemePreference,
    readStoredPreference,
    resolveTheme,
    type ResolvedTheme,
    type ThemePreference,
} from "@/lib/theme";

export interface ThemeState {
    /** The stored choice, including `system`. */
    preference: ThemePreference;
    /** The theme actually painted right now. */
    resolvedTheme: ResolvedTheme;
}

export interface ThemeContextValue extends ThemeState {
    setPreference: (preference: ThemePreference) => void;
    /** False during SSR and the hydrating render; the stored choice is unknown until then. */
    ready: boolean;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * What the server renders. It is a distinct object identity, which is also how
 * `ready` is derived — any other snapshot means the client store has been read.
 */
const SERVER_STATE: ThemeState = {
    preference: DEFAULT_THEME_PREFERENCE,
    resolvedTheme: "light",
};

// ── External store ────────────────────────────────────────────────
// The theme lives outside React (localStorage + a media query), so it is read
// through useSyncExternalStore. That keeps the hydrating render identical to
// the server's while still adopting the real value immediately afterwards,
// without a setState-in-effect cascade.

let state: ThemeState = SERVER_STATE;
let initialized = false;
const listeners = new Set<() => void>();

function publish(next: ThemeState): void {
    if (
        next.preference === state.preference &&
        next.resolvedTheme === state.resolvedTheme &&
        state !== SERVER_STATE
    ) {
        return;
    }
    state = next;
    applyTheme(next.resolvedTheme);
    listeners.forEach((listener) => listener());
}

function getSnapshot(): ThemeState {
    if (!initialized) {
        initialized = true;
        const preference = readStoredPreference();
        state = { preference, resolvedTheme: resolveTheme(preference) };
    }
    return state;
}

function getServerSnapshot(): ThemeState {
    return SERVER_STATE;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);

    const media = window.matchMedia(DARK_QUERY);

    // Follow the OS while the preference is `system`.
    const onMediaChange = () => {
        if (state.preference !== "system") return;
        publish({
            preference: "system",
            resolvedTheme: resolveTheme("system"),
        });
    };

    // Keep other tabs in step.
    const onStorage = (event: StorageEvent) => {
        if (event.key !== THEME_STORAGE_KEY) return;
        const preference = isThemePreference(event.newValue)
            ? event.newValue
            : DEFAULT_THEME_PREFERENCE;
        publish({ preference, resolvedTheme: resolveTheme(preference) });
    };

    media.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);

    return () => {
        listeners.delete(listener);
        media.removeEventListener("change", onMediaChange);
        window.removeEventListener("storage", onStorage);
    };
}

export interface ThemeProviderProps {
    children: ReactNode;
}

/** Owns the theme preference and keeps `<html data-theme>` in sync. */
export function ThemeProvider({ children }: ThemeProviderProps) {
    const snapshot = useSyncExternalStore(
        subscribe,
        getSnapshot,
        getServerSnapshot,
    );

    // A response that is itself a 404 is rendered in the browser from an empty
    // document, where the head script never runs. Apply the theme before the
    // first paint there; after a normal load this repeats what it already did.
    useLayoutEffect(() => {
        applyTheme(getSnapshot().resolvedTheme);
    }, []);

    const setPreference = useCallback((preference: ThemePreference) => {
        publish({ preference, resolvedTheme: resolveTheme(preference) });
        try {
            window.localStorage.setItem(THEME_STORAGE_KEY, preference);
        } catch {
            // The preference simply does not persist when storage is unavailable.
        }
    }, []);

    const value = useMemo<ThemeContextValue>(
        () => ({
            preference: snapshot.preference,
            resolvedTheme: snapshot.resolvedTheme,
            setPreference,
            ready: snapshot !== SERVER_STATE,
        }),
        [snapshot, setPreference],
    );

    return <ThemeContext value={value}>{children}</ThemeContext>;
}
