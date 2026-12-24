/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createInvitationAction } from "@/features/workspace/actions/create-invitation";
import { createWorkspaceAction } from "@/features/workspace/actions/create-workspace";
import { joinPublicWorkspaceAction } from "@/features/workspace/actions/join-public-workspace";
import { joinWorkspaceAction } from "@/features/workspace/actions/join-workspace";
import { removeMemberAction } from "@/features/workspace/actions/remove-member";
import { updateMemberRoleAction } from "@/features/workspace/actions/update-member-role";
import { CreateWorkspaceDialog } from "@/features/workspace/components/create-workspace-dialog";
import { InviteSection } from "@/features/workspace/components/invite-section";
import { JoinPublicButton } from "@/features/workspace/components/join-public-button";
import { JoinWorkspaceButton } from "@/features/workspace/components/join-workspace-button";
import { MembersList } from "@/features/workspace/components/members-list";
import { PaginationControls } from "@/features/workspace/components/pagination-controls";
import { WorkspaceSearchBar } from "@/features/workspace/components/workspace-search-bar";
import { mockDialogElement } from "@/test/dialog-element";

const push = jest.fn();
let search = "";
jest.mock("next/navigation", () => ({
    useRouter: () => ({ push }),
    useSearchParams: () => new URLSearchParams(search),
}));
jest.mock("@/features/workspace/actions/create-invitation", () => ({
    createInvitationAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/create-workspace", () => ({
    createWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/join-public-workspace", () => ({
    joinPublicWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/join-workspace", () => ({
    joinWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/remove-member", () => ({
    removeMemberAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/update-member-role", () => ({
    updateMemberRoleAction: jest.fn(),
}));
jest.mock("@/features/workspace/components/leave-workspace-button", () => ({
    LeaveWorkspaceButton: () => <button>Leave workspace</button>,
}));

beforeAll(mockDialogElement);
beforeEach(() => {
    search = "";
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("InviteSection", () => {
    it("makes a link with the chosen role and copies it", async () => {
        const user = userEvent.setup();
        jest.mocked(createInvitationAction).mockResolvedValue({
            success: true,
            data: { token: "tok", role: "GUEST" },
        });
        render(<InviteSection workspaceId="w1" />);

        await user.click(button("Guest"));
        expect(button("Guest")).toHaveAttribute("aria-pressed", "true");
        await user.click(button("Generate invite link"));

        expect(createInvitationAction).toHaveBeenCalledWith("w1", "GUEST");
        const link = `${window.location.origin}/invite/tok`;
        expect(await screen.findByLabelText("Shareable link")).toHaveValue(
            link,
        );

        await user.click(button("Copy link"));
        expect(await navigator.clipboard.readText()).toBe(link);
        expect(
            await screen.findByRole("button", { name: "Copied" }),
        ).toBeInTheDocument();
    });

    it("says why no link was made", async () => {
        jest.mocked(createInvitationAction).mockResolvedValue({
            error: "Forbidden",
        });
        render(<InviteSection workspaceId="w1" />);
        await userEvent.click(button("Generate invite link"));
        expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
        expect(screen.queryByLabelText("Shareable link")).toBeNull();
    });
});

describe("CreateWorkspaceDialog", () => {
    async function submit(name: string) {
        const user = userEvent.setup();
        render(<CreateWorkspaceDialog />);
        await user.click(button("New Workspace"));
        const field = screen.getByLabelText(/Workspace Name/);
        expect(field).toHaveFocus();
        await user.type(field, name);
        await user.click(button("Create"));
        return user;
    }

    it("keeps a refused name and shows the error at the field", async () => {
        jest.mocked(createWorkspaceAction).mockResolvedValue({
            success: false,
            error: "Name must be at least 2 characters",
            field: "name",
            sessionEnded: false,
            name: "P",
        });
        const user = await submit("P");
        await waitFor(() =>
            expect(
                screen.getByLabelText(/Workspace Name/),
            ).toHaveAccessibleDescription(/at least 2 characters/),
        );
        expect(screen.getByLabelText(/Workspace Name/)).toHaveValue("P");

        await user.click(button("Cancel"));
        expect(screen.queryByLabelText(/Workspace Name/)).toBeNull();
    });

    it("offers to log in again once the session has ended", async () => {
        jest.mocked(createWorkspaceAction).mockResolvedValue({
            success: false,
            error: "Your session has ended.",
            field: null,
            sessionEnded: true,
            name: "Pit wall",
        });
        await submit("Pit wall");
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Your session has ended.");
        expect(
            within(alert).getByRole("link", { name: "Log in" }),
        ).toHaveAttribute("href", "/login?callbackUrl=%2Fdashboard");
    });
});

describe("joining", () => {
    it("a public workspace turns the button into a way in", async () => {
        jest.mocked(joinPublicWorkspaceAction).mockResolvedValue({
            success: true,
        });
        render(<JoinPublicButton workspaceId="w1" isMember={false} />);
        await userEvent.click(button("Join Workspace"));
        expect(joinPublicWorkspaceAction).toHaveBeenCalledWith("w1");
        expect(
            await screen.findByRole("link", { name: "Open workspace" }),
        ).toHaveAttribute("href", "/w1");
    });

    it("a public workspace says why it failed, and can be tried again", async () => {
        jest.mocked(joinPublicWorkspaceAction).mockResolvedValue({
            error: "This workspace is not public",
        });
        render(<JoinPublicButton workspaceId="w1" isMember={false} />);
        await userEvent.click(button("Join Workspace"));
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "not public",
        );
        expect(button("Join Workspace")).toBeEnabled();
    });

    it("by invitation says why the link did not work", async () => {
        jest.mocked(joinWorkspaceAction).mockResolvedValue({
            error: "This invitation link has expired",
        });
        render(<JoinWorkspaceButton token="tok" />);
        await userEvent.click(button("Accept Invitation"));
        expect(joinWorkspaceAction).toHaveBeenCalledWith("tok");
        expect(await screen.findByRole("alert")).toHaveTextContent("expired");
    });
});

describe("MembersList", () => {
    const members = [
        {
            id: "m1",
            role: "ADMIN",
            user: { id: "u1", name: "Ada", email: "ada@x.co", image: null },
        },
        {
            id: "m2",
            role: "MEMBER",
            user: { id: "u2", name: "Ben", email: "ben@x.co", image: null },
        },
    ];
    const show = (role: string) =>
        render(
            <MembersList
                workspaceId="w1"
                members={members}
                currentUserId="u1"
                currentUserRole={role}
            />,
        );

    it("lets an admin manage others, but only leave themselves", () => {
        show("ADMIN");
        expect(screen.getAllByRole("combobox").map((el) => el.id)).toEqual([
            "member-role-m2",
        ]);
        expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(
            1,
        );
        expect(button("Leave workspace")).toBeInTheDocument();
    });

    it("lets a member manage nobody", () => {
        show("MEMBER");
        expect(screen.queryByRole("combobox")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    });

    it("changes a role, and puts it back when refused", async () => {
        show("ADMIN");
        const select = screen.getByLabelText("Role for Ben");
        jest.mocked(updateMemberRoleAction).mockResolvedValue({
            success: true,
        });
        await userEvent.selectOptions(select, "GUEST");
        expect(updateMemberRoleAction).toHaveBeenCalledWith({
            workspaceId: "w1",
            memberId: "m2",
            role: "GUEST",
        });
        await waitFor(() => expect(select).toBeEnabled());
        expect(select).toHaveValue("GUEST");

        jest.mocked(updateMemberRoleAction).mockResolvedValue({
            success: false,
            error: "Forbidden",
        });
        await userEvent.selectOptions(select, "ADMIN");
        await waitFor(() =>
            expect(select).toHaveAccessibleDescription("Forbidden"),
        );
        await waitFor(() => expect(select).toBeEnabled());
        expect(select).toHaveValue("GUEST");

        jest.mocked(updateMemberRoleAction).mockRejectedValue(
            new Error("offline"),
        );
        await userEvent.selectOptions(select, "ADMIN");
        await waitFor(() =>
            expect(select).toHaveAccessibleDescription(/Could not reach/),
        );
        expect(select).toHaveValue("GUEST");
    });

    it("asks before removing someone, and stays open when it fails", async () => {
        show("ADMIN");
        await userEvent.click(button("Remove Ben"));
        expect(removeMemberAction).not.toHaveBeenCalled();

        jest.mocked(removeMemberAction).mockResolvedValue({
            error: "Member not found in this workspace",
        });
        const dialog = screen.getByRole("dialog");
        const confirm = within(dialog).getByRole("button", {
            name: "Remove member",
        });
        await userEvent.click(confirm);
        expect(removeMemberAction).toHaveBeenCalledWith("w1", "m2");
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
            "Member not found",
        );

        jest.mocked(removeMemberAction).mockResolvedValue({ success: true });
        await waitFor(() => expect(confirm).toBeEnabled());
        await userEvent.click(confirm);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });
});

describe("finding public workspaces", () => {
    it("searches from the first page, and clears the search", async () => {
        search = "tab=my&page=4&query=old";
        render(<WorkspaceSearchBar tabName="public" initialQuery="old" />);
        const field = screen.getByRole("searchbox");
        await userEvent.clear(field);
        await userEvent.type(field, " pit wall {Enter}");
        expect(push).toHaveBeenLastCalledWith(
            "/dashboard?tab=public&page=1&query=pit+wall",
        );
        await userEvent.click(button("Clear"));
        expect(field).toHaveValue("");
        expect(push).toHaveBeenLastCalledWith("/dashboard?tab=public&page=1");
    });

    it("keeps the search while paging, and stops at both ends", () => {
        search = "query=pit";
        const pages = (currentPage: number, totalPages = 3) => (
            <PaginationControls
                currentPage={currentPage}
                totalPages={totalPages}
                totalCount={13}
                tabName="public"
            />
        );
        const { rerender, container } = render(pages(1));
        expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
            "href",
            "/dashboard?query=pit&tab=public&page=2",
        );
        expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();

        rerender(pages(3));
        expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
        expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
            "href",
            "/dashboard?query=pit&tab=public&page=2",
        );

        rerender(pages(1, 1));
        expect(container).toBeEmptyDOMElement();
    });
});
