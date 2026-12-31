/** What the user picked. `system` defers to the OS setting. */
export type ThemePreference = "light" | "dark" | "system";

/** What is actually painted — `system` is always resolved to one of these. */
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "theme";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";

export const DARK_QUERY = "(prefers-color-scheme: dark)";

export const THEME_PREFERENCES: ThemePreference[] = ["light", "dark", "system"];

export function isThemePreference(value: unknown): value is ThemePreference {
    return value === "light" || value === "dark" || value === "system";
}

/**
 * Runs synchronously in <head> before the first paint, so the saved theme is
 * applied to <html> before the browser has anything to flash.
 *
 * It is deliberately dependency-free and wrapped in try/catch: a blocked
 * localStorage (private windows, cookie-blocking extensions) must degrade to
 * the server-rendered light default rather than throw and abort the script.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");var t=p==="light"||p==="dark"?p:(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
    if (preference !== "system") return preference;
    return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

export function readStoredPreference(): ThemePreference {
    try {
        const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
        return isThemePreference(stored) ? stored : DEFAULT_THEME_PREFERENCE;
    } catch {
        // Storage can be blocked outright; fall back to following the OS.
        return DEFAULT_THEME_PREFERENCE;
    }
}

/**
 * Write the theme to the document immediately, outside React's render cycle.
 *
 * Consumers that read the resolved tokens back out of the cascade during render
 * (the ECharts widgets) would otherwise see the previous theme for one render,
 * because an effect runs after the render it belongs to.
 */
export function applyTheme(theme: ResolvedTheme): void {
    document.documentElement.setAttribute("data-theme", theme);
}
