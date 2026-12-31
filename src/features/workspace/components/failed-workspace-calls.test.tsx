/**
 * @jest-environment jsdom
 */
import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createInvitationAction } from "@/features/workspace/actions/create-invitation";
import { createWorkspaceAction } from "@/features/workspace/actions/create-workspace";
import { joinPublicWorkspaceAction } from "@/features/workspace/actions/join-public-workspace";
import { joinWorkspaceAction } from "@/features/workspace/actions/join-workspace";
import { leaveWorkspaceAction } from "@/features/workspace/actions/leave-workspace";
import { removeMemberAction } from "@/features/workspace/actions/remove-member";
import { updateWorkspaceAction } from "@/features/workspace/actions/update-workspace";
import { CreateWorkspaceDialog } from "@/features/workspace/components/create-workspace-dialog";
import { InviteSection } from "@/features/workspace/components/invite-section";
import { JoinPublicButton } from "@/features/workspace/components/join-public-button";
import { JoinWorkspaceButton } from "@/features/workspace/components/join-workspace-button";
import { LeaveWorkspaceButton } from "@/features/workspace/components/leave-workspace-button";
import { RemoveMemberButton } from "@/features/workspace/components/remove-member-button";
import { UpdateWorkspaceForm } from "@/features/workspace/components/update-workspace-form";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
    ...jest.requireActual("next/navigation"),
    useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock("@/features/workspace/actions/create-invitation", () => ({
    createInvitationAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/create-workspace", () => ({
    createWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/get-transfer-candidates", () => ({
    getTransferCandidatesAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/join-public-workspace", () => ({
    joinPublicWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/join-workspace", () => ({
    joinWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/leave-workspace", () => ({
    leaveWorkspaceAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/remove-member", () => ({
    removeMemberAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/update-workspace", () => ({
    updateWorkspaceAction: jest.fn(),
}));

const lost = () => new TypeError("Failed to fetch");
// Waits: a button says it is busy for a moment after a failure shows.
const clickButton = async (name: string | RegExp) =>
    userEvent.click(await screen.findByRole("button", { name }));

beforeAll(() => {
    // jsdom does not implement the modal methods of <dialog>.
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

it.each<[string, jest.Mock, ReactNode, string | null, string | RegExp]>([
    [
        "joining a public workspace",
        jest.mocked(joinPublicWorkspaceAction),
        <JoinPublicButton key="1" workspaceId="w1" isMember={false} />,
        null,
        "Join Workspace",
    ],
    [
        "accepting an invitation",
        jest.mocked(joinWorkspaceAction),
        <JoinWorkspaceButton key="2" token="t" />,
        null,
        "Accept Invitation",
    ],
    [
        "removing a member",
        jest.mocked(removeMemberAction),
        <RemoveMemberButton
            key="3"
            workspaceId="w1"
            memberId="m1"
            memberName="Bo"
        />,
        "Remove Bo",
        "Remove member",
    ],
    [
        "leaving a workspace",
        jest.mocked(leaveWorkspaceAction),
        <LeaveWorkspaceButton
            key="4"
            workspaceId="w1"
            workspaceName="Pit wall"
            userRole="MEMBER"
        />,
        "Leave Pit wall",
        "Leave Workspace",
    ],
    [
        "making an invite link",
        jest.mocked(createInvitationAction),
        <InviteSection key="5" workspaceId="w1" />,
        null,
        "Generate invite link",
    ],
])(
    "%s without an answer shows a message and can be tried again",
    async (_name, action, element, opener, submit) => {
        mockRefresh.mockClear();
        action.mockRejectedValueOnce(lost());
        action.mockResolvedValueOnce({ error: "The server's own answer" });
        render(element);

        if (opener) await clickButton(opener);
        await clickButton(submit);
        expect(await screen.findByRole("alert")).toHaveTextContent(
            /^The connection was lost, so we cannot tell .+\. .+\.$/,
        );
        // Reloading without a connection would lose the page.
        expect(mockRefresh).not.toHaveBeenCalled();

        await clickButton(submit);
        expect(
            await screen.findByText("The server's own answer"),
        ).toBeInTheDocument();
        expect(action).toHaveBeenCalledTimes(2);
    },
);

it("keeps the name typed for a new workspace", async () => {
    jest.mocked(createWorkspaceAction).mockRejectedValueOnce(lost());
    render(<CreateWorkspaceDialog />);
    await clickButton("New Workspace");
    await userEvent.type(screen.getByLabelText(/Workspace Name/), "Pit wall");
    await clickButton("Create");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /look for it before trying again/,
    );
    expect(screen.getByLabelText(/Workspace Name/)).toHaveValue("Pit wall");
});

it("keeps changed workspace settings", async () => {
    jest.mocked(updateWorkspaceAction).mockRejectedValueOnce(lost());
    render(<UpdateWorkspaceForm workspaceId="w1" initialName="Acme" />);
    const name = screen.getByLabelText("Workspace name");
    await userEvent.clear(name);
    await userEvent.type(name, "Pit wall");
    await userEvent.click(screen.getByRole("radio", { name: /Public/ }));
    await clickButton("Save changes");

    expect(await screen.findByRole("alert")).toHaveTextContent(
        /safe to try again/,
    );
    expect(name).toHaveValue("Pit wall");
    expect(screen.getByRole("radio", { name: /Public/ })).toBeChecked();
});

describe("InviteSection", () => {
    async function makeLink() {
        jest.mocked(createInvitationAction).mockResolvedValueOnce({
            success: true,
            data: { token: "abc" },
        } as Awaited<ReturnType<typeof createInvitationAction>>);
        render(<InviteSection workspaceId="w1" />);
        await clickButton("Generate invite link");
        return screen.findByLabelText(/Shareable link/);
    }

    it("keeps the last link when making another one fails", async () => {
        const link = await makeLink();
        jest.mocked(createInvitationAction).mockRejectedValueOnce(lost());
        await clickButton("Generate another link");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            /safe to try again/,
        );
        expect(link).toBeInTheDocument();
    });

    it.each([
        ["refused", { writeText: () => Promise.reject(new Error("denied")) }],
        ["missing", undefined],
    ])("says so when the clipboard is %s", async (_name, clipboard) => {
        await makeLink();
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: clipboard,
        });
        // Not userEvent, which installs a clipboard of its own.
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            /could not be copied/,
        );
        expect(
            screen.queryByRole("button", { name: "Copied" }),
        ).not.toBeInTheDocument();
    });
});
