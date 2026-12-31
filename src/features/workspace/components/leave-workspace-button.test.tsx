/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { getTransferCandidatesAction } from "@/features/workspace/actions/get-transfer-candidates";
import { LeaveWorkspaceButton } from "@/features/workspace/components/leave-workspace-button";

jest.mock("@/features/workspace/actions/get-transfer-candidates", () => ({
    getTransferCandidatesAction: jest.fn(),
}));
jest.mock("@/features/workspace/actions/leave-workspace", () => ({
    leaveWorkspaceAction: jest.fn(),
}));
jest.mock("next/navigation", () => ({
    useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const load = jest.mocked(getTransferCandidatesAction);
const candidate = {
    id: "m2",
    role: "MEMBER",
    user: { id: "u2", name: "Asha", email: null, image: null },
};

beforeAll(() => {
    // jsdom does not implement the modal methods of <dialog>.
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

describe("LeaveWorkspaceButton", () => {
    it("loads the members when a refresh makes the person an admin", async () => {
        load.mockResolvedValue({ success: true, data: [candidate] });
        const { rerender } = render(
            <LeaveWorkspaceButton workspaceId="w1" userRole="MEMBER" />,
        );
        await userEvent.click(screen.getByRole("button", { name: /^Leave/ }));
        expect(load).not.toHaveBeenCalled();

        rerender(<LeaveWorkspaceButton workspaceId="w1" userRole="ADMIN" />);
        expect(screen.queryByText("only member")).not.toBeInTheDocument();
        expect(
            await screen.findByRole("button", { name: /Asha/ }),
        ).toHaveAttribute("aria-pressed", "true");
    });

    it("says loading failed, not 'only member', and can retry", async () => {
        load.mockRejectedValueOnce(new Error("offline"));
        load.mockResolvedValueOnce({ success: true, data: [] });
        render(<LeaveWorkspaceButton workspaceId="w1" userRole="ADMIN" />);
        await userEvent.click(screen.getByRole("button", { name: /^Leave/ }));

        expect(
            await screen.findByText(/Failed to load workspace members/),
        ).toBeInTheDocument();
        expect(screen.queryByText("only member")).not.toBeInTheDocument();

        await userEvent.click(
            screen.getByRole("button", { name: "Try again" }),
        );
        expect(await screen.findByText("only member")).toBeInTheDocument();
    });
});
