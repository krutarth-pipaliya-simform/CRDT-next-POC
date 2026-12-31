/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { SettingsNav } from "@/features/workspace/components/settings-nav";

let pathname = "";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));

it.each([
    ["/w1/settings", "General"],
    ["/w1/settings/members", "Members"],
    ["/w1/settings/billing/history", "Billing"],
])("marks only the open section at %s", (path, label) => {
    pathname = path;
    render(<SettingsNav workspaceId="w1" />);
    const current = screen
        .getAllByRole("link")
        .filter((el) => el.getAttribute("aria-current") === "page");
    expect(current.map((el) => el.textContent)).toEqual([label]);
});
