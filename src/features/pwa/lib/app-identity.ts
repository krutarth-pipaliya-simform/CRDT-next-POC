export const APP_NAME = "Converge";

/**
 * `--color-paddock-paper` in each theme. The manifest and the theme-color tag
 * are read outside the page's CSS, so the values are repeated here; a test
 * checks them against `globals.css`.
 */
export const APP_BACKGROUND = {
    light: "#f4f4ed",
    dark: "#121310",
} as const;
