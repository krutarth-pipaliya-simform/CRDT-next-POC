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

    it("says that a paid plan ends at once, without a refund", async () => {
        render(<DeleteWorkspaceButton workspaceId="w1" paidPlanName="Pro" />);
        await userEvent.click(trigger());
        expect(
            screen.getByRole("group", { name: /Are you sure/ }),
        ).toHaveAccessibleDescription(/Pro plan ends at once.*not refunded/);
    });

    it("says nothing about a plan on a free workspace", async () => {
        render(<DeleteWorkspaceButton workspaceId="w1" />);
        await userEvent.click(trigger());
        expect(screen.queryByText(/plan/)).not.toBeInTheDocument();
    });

    it("asks again before deleting a plan Stripe has no record of", async () => {
        jest.mocked(deleteWorkspaceAction)
            .mockResolvedValueOnce({ error: "No record", planUnknown: true })
            .mockResolvedValueOnce({ error: "Other failure" });
        render(<DeleteWorkspaceButton workspaceId="w1" paidPlanName="Pro" />);
        await userEvent.click(trigger());
        await userEvent.click(screen.getByRole("button", { name: /^Yes/ }));
        expect(deleteWorkspaceAction).toHaveBeenLastCalledWith("w1", false);
        expect(await screen.findByRole("alert")).toHaveTextContent("No record");
        await waitFor(() => expect(cancel()).toHaveFocus());
        // No promise about charges that cannot be checked.
        expect(screen.queryByText(/not be charged/)).not.toBeInTheDocument();

        await userEvent.click(
            screen.getByRole("button", { name: "Delete anyway" }),
        );
        expect(deleteWorkspaceAction).toHaveBeenLastCalledWith("w1", true);
        // Any other answer takes the special confirmation back.
        expect(await screen.findByRole("alert")).toHaveTextContent("Other");
        expect(screen.getByRole("button", { name: /^Yes/ })).toBeVisible();
    });

    it("forgets that confirmation after Cancel", async () => {
        jest.mocked(deleteWorkspaceAction).mockResolvedValue({
            error: "No record",
            planUnknown: true,
        });
        render(<DeleteWorkspaceButton workspaceId="w1" paidPlanName="Pro" />);
        await userEvent.click(trigger());
        await userEvent.click(screen.getByRole("button", { name: /^Yes/ }));
        await screen.findByRole("button", { name: "Delete anyway" });
        await userEvent.click(cancel());
        await userEvent.click(trigger());
        expect(screen.getByRole("button", { name: /^Yes/ })).toBeVisible();
    });
});
