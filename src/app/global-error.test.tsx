/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { THEME_STORAGE_KEY } from "@/lib/theme";

import GlobalError from "./global-error";

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

function renderBoundary() {
    // The boundary brings its own <html>, so it renders into the document.
    render(<GlobalError error={new Error("boom")} retry={jest.fn()} />, {
        container: document,
    });
}

beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    window.localStorage.clear();
});
afterEach(() => jest.restoreAllMocks());

it("applies the stored theme, with a script the browser would not run", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    renderBoundary();

    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    // Next's React logs an error for an executable script created in the
    // browser; the React that Jest loads does not, so check the type itself.
    expect(document.querySelector("head script")).toHaveAttribute(
        "type",
        "text/plain",
    );
});

it("still shows the page when storage and media queries both throw", () => {
    const blocked = () => {
        throw new Error("blocked");
    };
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    window.matchMedia = jest.fn(blocked);
    renderBoundary();

    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
});
