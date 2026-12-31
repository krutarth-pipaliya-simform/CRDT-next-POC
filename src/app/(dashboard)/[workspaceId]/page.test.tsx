/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { signInAs } from "@/test/mock-auth";

import WorkspacePage from "./page";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    verifyWorkspaceRole: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspace", () => ({
    getWorkspace: jest.fn(),
}));
jest.mock("@/features/workspace/components/join-public-button", () => ({
    JoinPublicButton: () => <button>Join Workspace</button>,
}));
jest.mock("@/features/workspace/components/leave-workspace-button", () => ({
    LeaveWorkspaceButton: () => <button>Leave Workspace</button>,
}));

const member = {
    id: "m1",
    userId: "u1",
    role: "GUEST",
    user: { id: "u1", name: "Gia", email: null, image: null },
};

async function renderAs(members: unknown[]) {
    signInAs("u1");
    jest.mocked(verifyWorkspaceRole).mockResolvedValue("GUEST");
    jest.mocked(getWorkspace).mockResolvedValue({
        id: "w1",
        name: "Pub Lab",
        visibility: "PUBLIC",
        documents: [],
        tasks: [],
        members,
    } as never);
    render(
        await WorkspacePage({ params: Promise.resolve({ workspaceId: "w1" }) }),
    );
}

const button = (name: string) => screen.queryByRole("button", { name });

describe("the workspace overview for the GUEST role", () => {
    it("lets a guest member leave, and does not offer to join", async () => {
        await renderAs([member]);
        expect(button("Leave Workspace")).toBeInTheDocument();
        expect(button("Join Workspace")).not.toBeInTheDocument();
        expect(
            screen.getByText("You are a guest in this workspace."),
        ).toBeInTheDocument();
    });

    it("lets a visitor join, with nothing to leave", async () => {
        await renderAs([]);
        expect(button("Join Workspace")).toBeInTheDocument();
        expect(button("Leave Workspace")).not.toBeInTheDocument();
    });
});
