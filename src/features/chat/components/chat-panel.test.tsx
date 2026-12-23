/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";

import { useWorkspaceChat } from "../hooks/use-workspace-chat";
import type { ChatAccess } from "../types";
import { ChatPanel } from "./chat-panel";

jest.mock("../hooks/use-workspace-chat", () => ({
    useWorkspaceChat: jest.fn(),
}));
jest.mock("./message-list", () => ({ MessageList: () => null }));

const ada = { id: "u1", name: "Ada" };
const panel = (access: ChatAccess, canPost = true, currentUser = ada) => {
    jest.mocked(useWorkspaceChat).mockReturnValue({
        messages: [],
        participants: [],
        typingUsers: [],
        connectionStatus: "synced",
        access,
        isSending: false,
        seenBy: new Map(),
        sendMessage: jest.fn(),
        notifyTyping: jest.fn(),
        retryMessage: jest.fn(),
    });
    return (
        <ChatPanel
            workspaceId="w1"
            workspaceName="Team"
            initialMessages={[]}
            initialReadReceipts={[]}
            currentUser={currentUser}
            canPost={canPost}
            canJoin={false}
            collabTicket={null}
        />
    );
};

it.each([
    ["read_only", /changed to Guest/, true],
    ["none", /no longer have access/, true],
    ["other_user", /someone else is logged in.*reload/i, true],
    ["signed_out", /signed out/, false],
] as const)("explains %s and keeps the draft", (access, notice, isLocked) => {
    const { rerender } = render(panel("unchanged"));
    expect(screen.queryByRole("alert")).toBeNull();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "my draft" } });

    rerender(panel(access));
    expect(screen.getByRole("alert")).toHaveTextContent(notice);
    expect(box).toHaveValue("my draft");
    expect(box.hasAttribute("readonly")).toBe(isLocked);
});

it("stays the opener's page when a refresh brings another user", () => {
    const { rerender } = render(panel("unchanged"));
    rerender(panel("unchanged", true, { id: "u2", name: "Ben" }));
    expect(jest.mocked(useWorkspaceChat).mock.lastCall?.[0].currentUser).toBe(
        ada,
    );
});

it("tells a visitor who lost access so, not to join", () => {
    render(panel("none", false));
    expect(screen.getByRole("alert")).toHaveTextContent(/no longer have/);
    expect(screen.queryByText(/as a guest/)).toBeNull();
});
