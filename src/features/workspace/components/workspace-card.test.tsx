/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import {
    splitDisplayName,
    WorkspaceCard,
    type WorkspaceCardMember,
} from "@/features/workspace/components/workspace-card";

jest.mock("@/features/workspace/components/leave-workspace-button", () => ({
    LeaveWorkspaceButton: () => <button>Leave</button>,
}));
jest.mock("@/features/workspace/components/join-public-button", () => ({
    JoinPublicButton: () => <button>Join</button>,
}));

const me = (role: string): WorkspaceCardMember => ({ userId: "u1", role });
const other: WorkspaceCardMember = {
    userId: "u2",
    role: "ADMIN",
    user: { name: "Ben", image: null },
};

function show(mode: "my" | "public", members: WorkspaceCardMember[]) {
    render(
        <WorkspaceCard
            workspace={{
                id: "w1",
                name: "Pit wall",
                visibility: "PUBLIC",
                members,
                _count: { members: members.length },
            }}
            currentUserId="u1"
            mode={mode}
        />,
    );
}

it("lets a visitor look at a public workspace or join it", () => {
    show("public", [other]);
    expect(screen.getByRole("link", { name: "View as guest" })).toHaveAttribute(
        "href",
        "/w1",
    );
    expect(screen.getByRole("button", { name: "Join" })).toBeInTheDocument();
    expect(screen.getByText("1 person")).toBeInTheDocument();
});

it.each([
    ["GUEST", "You are a guest"],
    ["MEMBER", "You are a member"],
])("does not offer joining to someone already in it as %s", (role, tab) => {
    show("public", [me(role), other]);
    expect(screen.getByText(tab)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    expect(screen.getByText("2 people")).toBeInTheDocument();
});

it("offers leaving on the caller's own list", () => {
    show("my", [me("ADMIN")]);
    expect(screen.getByText("Just you")).toBeInTheDocument();
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument();
});

it.each([
    ["Pit wall crew", { serif: "Pit", heavy: "wall crew" }],
    [" Garage ", { serif: "", heavy: "Garage" }],
])("sets the name %j in two voices", (name, parts) => {
    expect(splitDisplayName(name)).toEqual(parts);
});
