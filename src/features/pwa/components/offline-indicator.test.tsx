/**
 * @jest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InstallAppItem } from "@/features/pwa/components/install-app-item";
import { OfflineIndicator } from "@/features/pwa/components/offline-indicator";
import { getSavedCopyTime } from "@/features/pwa/lib/saved-pages";
import { savedCopyStore } from "@/features/pwa/stores/saved-copy-store";

let pathname = "/";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));
jest.mock("@/features/pwa/lib/saved-pages", () => ({
    getSavedCopyTime: jest.fn(),
}));

const goes = (online: boolean) =>
    act(() => {
        jest.spyOn(navigator, "onLine", "get").mockReturnValue(online);
        window.dispatchEvent(new Event(online ? "online" : "offline"));
    });
const show = async () => {
    const view = render(<OfflineIndicator />);
    await act(async () => {});
    return view;
};

beforeEach(() => {
    pathname = "/";
    savedCopyStore.setState({ copy: null });
    jest.mocked(getSavedCopyTime).mockResolvedValue(null);
});
afterEach(() => jest.restoreAllMocks());

it("says when the connection goes, and stops when it is back", async () => {
    await show();
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    goes(false);
    expect(status).toHaveTextContent("You are offline.");
    goes(true);
    expect(status).toBeEmptyDOMElement();
});

it("says a page is a saved copy, on that page only", async () => {
    jest.mocked(getSavedCopyTime).mockResolvedValue(Date.UTC(2026, 2, 1, 9));
    const { rerender } = await show();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/copy saved Mar 1, 2026/);
    // Back online the page can be fetched fresh.
    expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
    goes(false);
    expect(status).toHaveTextContent(/offline.*copy saved/);
    expect(screen.queryByRole("button")).toBeNull();
    goes(true);
    pathname = "/w1";
    rerender(<OfflineIndicator />);
    expect(status).toBeEmptyDOMElement();
});

describe("InstallAppItem", () => {
    it("is not there when the app cannot be installed", () => {
        render(<InstallAppItem className="" />);
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("explains the steps on an iPhone, which has no prompt", async () => {
        // jsdom has none; not opened from the home screen.
        window.matchMedia = (() => ({ matches: false })) as never;
        jest.spyOn(navigator, "userAgent", "get").mockReturnValue(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
        );
        render(<InstallAppItem className="" />);
        const item = screen.getByRole("button", { name: "Install app" });
        expect(item).toHaveAttribute("aria-expanded", "false");
        await userEvent.click(item);
        expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
    });
});
