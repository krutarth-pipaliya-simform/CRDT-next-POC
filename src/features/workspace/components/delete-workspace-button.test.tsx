/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { deleteWorkspaceAction } from "@/features/workspace/actions/delete-workspace";
import { DeleteWorkspaceButton } from "@/features/workspace/components/delete-workspace-button";

jest.mock("@/features/workspace/actions/delete-workspace", () => ({
    deleteWorkspaceAction: jest.fn(),
}));

const trigger = () => screen.getByRole("button", { name: "Delete workspace" });
const cancel = () => screen.getByRole("button", { name: "Cancel" });

describe("DeleteWorkspaceButton", () => {
    it("does not take focus when the page loads", () => {
        render(<DeleteWorkspaceButton workspaceId="w1" />);
        expect(document.body).toHaveFocus();
    });

    it.each(["{Escape}", "{Enter}"])(
        "starts on Cancel and gives focus back after %s",
        async (key) => {
            render(<DeleteWorkspaceButton workspaceId="w1" />);
            await userEvent.click(trigger());
            expect(cancel()).toHaveFocus();
            expect(
                screen.getByRole("group", { name: /Are you sure/ }),
            ).toBeInTheDocument();

            await userEvent.keyboard(key);
            expect(trigger()).toHaveFocus();
            expect(deleteWorkspaceAction).not.toHaveBeenCalled();
        },
    );

    it("announces a failure and returns focus to the question", async () => {
        jest.mocked(deleteWorkspaceAction).mockResolvedValue({
            error: "Forbidden",
        });
        render(<DeleteWorkspaceButton workspaceId="w1" />);
        await userEvent.click(trigger());
        await userEvent.click(screen.getByRole("button", { name: /^Yes/ }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
        await waitFor(() => expect(cancel()).toHaveFocus());
    });
});
