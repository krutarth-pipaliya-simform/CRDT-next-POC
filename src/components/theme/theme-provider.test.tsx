/**
 * @jest-environment jsdom
 */
import { render } from "@testing-library/react";

import { ThemeProvider } from "@/components/theme/theme-provider";
import { THEME_STORAGE_KEY } from "@/lib/theme";

describe("ThemeProvider", () => {
    it("applies the stored theme on mount when the head script never ran", () => {
        window.matchMedia = jest.fn().mockReturnValue({
            matches: false,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        });
        window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
        document.documentElement.setAttribute("data-theme", "light");

        render(<ThemeProvider>x</ThemeProvider>);

        expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
});
