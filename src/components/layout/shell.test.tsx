/**
 * @jest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { AccountMenu } from "@/components/layout/account-menu";
import { AppMenu } from "@/components/layout/app-menu";
import { WorkspaceNav } from "@/components/layout/workspace-nav";
import { WorkspaceSwitcher } from "@/components/layout/workspace-switcher";
import { updateUserStatusAction } from "@/features/presence/actions/update-user-status";
import type { UserStatusValue } from "@/schemas/presence";
import type { WorkspaceRole } from "@/schemas/workspace";
import { useShellUiStore } from "@/stores/shell-ui-store";
import { mockDialogElement } from "@/test/dialog-element";

let params: Record<string, string>;
let pathname: string;
jest.mock("next/navigation", () => ({
    useParams: () => params,
    usePathname: () => pathname,
}));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));
jest.mock("@/features/auth/components/logout-form", () => ({
    LogoutForm: ({ children }: { children: React.ReactNode }) => (
        <form>{children}</form>
    ),
}));
jest.mock("@/features/pwa/components/install-app-item", () => ({
    InstallAppItem: () => null,
}));
jest.mock("@/components/ui/theme-toggle", () => ({ ThemeToggle: () => null }));
jest.mock("@/features/presence/actions/update-user-status", () => ({
    updateUserStatusAction: jest.fn(),
}));
let online = new Map<string, UserStatusValue>();
jest.mock("@/features/presence/hooks/use-workspace-presence", () => ({
    useWorkspacePresence: () => online,
}));

const WORKSPACES = [
    { id: "w1", name: "Pit wall", role: "ADMIN" as const },
    { id: "w2", name: "Garage", role: "GUEST" as const },
];

beforeAll(mockDialogElement);
beforeEach(() => {
    params = { workspaceId: "w1" };
    pathname = "/w1/tasks";
    online = new Map();
    useShellUiStore.setState({ openPanel: null });
});

const links = (within_: HTMLElement) =>
    within(within_)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));

describe("AppMenu", () => {
    const open = async () => {
        render(
            <AppMenu
                workspaces={WORKSPACES}
                recentDocuments={[]}
                sessionId="s1"
            />,
        );
        await userEvent.click(screen.getByRole("button", { expanded: false }));
        return screen.getByRole("navigation", { name: "Main" });
    };

    it("lists the open workspace's sections and marks the current one", async () => {
        const nav = await open();
        expect(links(nav)).toContain("/w1/settings");
        expect(
            within(nav).getByRole("link", { current: "page" }),
        ).toHaveTextContent("Tasks");
    });

    it("offers settings only to an admin", async () => {
        params = { workspaceId: "w2" };
        expect(links(await open())).not.toContain("/w2/settings");
        expect(screen.getByText("Garage · Guest")).toBeInTheDocument();
    });

    it("lists the account pages outside a workspace, and closes on a choice", async () => {
        params = {};
        pathname = "/dashboard";
        const nav = await open();
        expect(links(nav)).toEqual([
            "/dashboard",
            expect.stringContaining("/profile"),
        ]);
        const link = within(nav).getByRole("link", { name: /Workspaces/ });
        link.addEventListener("click", (event) => event.preventDefault());
        await userEvent.click(link);
        expect(screen.queryByRole("dialog")).toBeNull();
    });
});

describe("WorkspaceSwitcher", () => {
    it("lists the caller's workspaces and closes on Escape", async () => {
        render(<WorkspaceSwitcher workspaces={WORKSPACES} />);
        const trigger = screen.getByRole("button", { name: /Pit wall/ });
        await userEvent.click(trigger);
        expect(screen.getByRole("link", { current: "page" })).toHaveAttribute(
            "href",
            "/w1",
        );
        expect(screen.getByRole("link", { name: "Garage" })).toHaveAttribute(
            "href",
            "/w2",
        );
        await userEvent.tab();
        await userEvent.keyboard("{Escape}");
        expect(trigger).toHaveAttribute("aria-expanded", "false");
        expect(trigger).toHaveFocus();
        expect(screen.queryByRole("link")).toBeNull();
    });

    it("keeps an emoji at the start of the name whole", () => {
        render(
            <WorkspaceSwitcher
                workspaces={[{ ...WORKSPACES[0], name: "😀 Pit wall" }]}
            />,
        );
        expect(screen.getByText("😀")).toBeInTheDocument();
    });

    it("is absent in a public workspace the caller has not joined", () => {
        params = { workspaceId: "w9" };
        const { container } = render(
            <WorkspaceSwitcher workspaces={WORKSPACES} />,
        );
        expect(container).toBeEmptyDOMElement();
    });
});

describe("AccountMenu", () => {
    const user = { id: "u1", name: "Ada", email: "ada@x.co", image: null };
    const open = async () => {
        render(<AccountMenu user={user} status="AVAILABLE" sessionId="s1" />);
        await userEvent.click(
            screen.getByRole("button", { name: /^Account menu, Ada/ }),
        );
    };
    const trigger = () => screen.getByRole("button", { name: /^Account menu/ });

    it("shows a chosen status while it is being saved", async () => {
        let finish!: (result: { success: false; error: string }) => void;
        jest.mocked(updateUserStatusAction).mockReturnValue(
            new Promise((resolve) => (finish = resolve)),
        );
        await open();
        await userEvent.click(screen.getByRole("radio", { name: /Busy/ }));
        expect(updateUserStatusAction).toHaveBeenCalledWith({ status: "BUSY" });
        expect(trigger()).toHaveAccessibleName("Account menu, Ada, Busy");

        // Refused: back to the saved one, with the reason.
        await act(async () =>
            finish({ success: false, error: "Could not save your status." }),
        );
        expect(trigger()).toHaveAccessibleName("Account menu, Ada, Available");
        expect(toast.error).toHaveBeenCalledWith("Could not save your status.");
    });

    it("says so when the server cannot be reached", async () => {
        jest.mocked(updateUserStatusAction).mockRejectedValue(new Error("x"));
        await open();
        await userEvent.click(screen.getByRole("radio", { name: /Away/ }));
        await waitFor(() =>
            expect(toast.error).toHaveBeenCalledWith(
                "Could not save your status.",
            ),
        );
    });

    it("does not save the status that is already set", async () => {
        await open();
        await userEvent.click(screen.getByRole("radio", { name: /Available/ }));
        expect(updateUserStatusAction).not.toHaveBeenCalled();
    });

    it("leads back from the profile, and closes on Escape or a click outside", async () => {
        await open();
        expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute(
            "href",
            `/profile?from=${encodeURIComponent("/w1/tasks")}`,
        );
        await userEvent.tab();
        await userEvent.keyboard("{Escape}");
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(trigger()).toHaveFocus();

        await userEvent.click(trigger());
        await userEvent.click(document.body);
        expect(screen.queryByRole("radiogroup")).toBeNull();
    });
});

describe("WorkspaceNav", () => {
    const members = ["Ada", "Ben"].map((name, index) => ({
        id: `u${index + 1}`,
        name,
        image: null,
    }));
    const show = (userRole: WorkspaceRole) =>
        render(
            <WorkspaceNav
                workspaceId="w1"
                userRole={userRole}
                members={members}
                presence={{
                    currentUserId: "u1",
                    status: "AVAILABLE",
                    statusAt: 1,
                    ticket: null,
                }}
            />,
        );

    it("shows who is online, first", () => {
        online = new Map([["u2", "BUSY"]]);
        show("MEMBER");
        const faces = document.querySelectorAll("[data-presence-user]");
        expect(
            [...faces].map((face) => [
                face.getAttribute("data-presence-user"),
                face.getAttribute("data-presence-status"),
            ]),
        ).toEqual([
            ["u2", "BUSY"],
            ["u1", "OFFLINE"],
        ]);
        expect(screen.getByText("1 online")).toBeInTheDocument();
    });

    it.each([
        ["ADMIN" as const, true],
        ["MEMBER" as const, false],
    ])("leads %s to the members page: %s", (role, linked) => {
        show(role);
        const hrefs = links(document.body);
        expect(hrefs.includes("/w1/settings/members")).toBe(linked);
        expect(hrefs.includes("/w1/settings")).toBe(linked);
        expect(screen.getByRole("link", { current: "page" })).toHaveTextContent(
            "Tasks",
        );
    });
});
