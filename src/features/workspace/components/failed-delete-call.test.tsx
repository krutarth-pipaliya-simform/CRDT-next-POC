/**
 * @jest-environment jsdom
 */
import { Component, type ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { redirect } from "next/navigation";

import { deleteWorkspaceAction } from "@/features/workspace/actions/delete-workspace";
import { DeleteWorkspaceButton } from "@/features/workspace/components/delete-workspace-button";
import { reportCallFailure } from "@/lib/report-error";

jest.mock("@/lib/report-error", () => ({ reportCallFailure: jest.fn() }));
jest.mock("@/features/workspace/actions/delete-workspace", () => ({
    deleteWorkspaceAction: jest.fn(),
}));

const action = jest.mocked(deleteWorkspaceAction);
const lost = () => new TypeError("Failed to fetch");
const onLine = jest.spyOn(navigator, "onLine", "get");
beforeEach(() => {
    onLine.mockReturnValue(true);
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const openQuestion = async (paidPlanName: string | null = "Pro") => {
    render(
        <DeleteWorkspaceButton workspaceId="w1" paidPlanName={paidPlanName} />,
    );
    await userEvent.click(button("Delete workspace"));
};
const failWith = async (error: Error, plan?: string | null) => {
    action.mockRejectedValueOnce(error);
    await openQuestion(plan);
    await userEvent.click(button(/^Yes/));
    expect(reportCallFailure).toHaveBeenCalledWith(
        "[workspace] delete call failed",
        error,
    );
    return screen.findByRole("alert");
};

it("says nothing was deleted when offline throughout", async () => {
    onLine.mockReturnValue(false);
    expect(await failWith(lost())).toHaveTextContent(
        "You are offline, so nothing was deleted. Try again when you are connected.",
    );
});

it("says nothing was deleted on an outdated page", async () => {
    expect(
        await failWith(
            Object.assign(new Error("gone"), {
                name: "UnrecognizedActionError",
            }),
        ),
    ).toHaveTextContent("The app was updated, so nothing was deleted. Reload");
});

it("claims nothing when the answer is lost, and names both things to check", async () => {
    const alert = await failWith(lost());
    expect(alert).toHaveTextContent(/we cannot tell/);
    expect(alert).toHaveTextContent(/reload.*was deleted/i);
    expect(alert).toHaveTextContent(/plan.*may already have ended/);
    expect(alert).not.toHaveTextContent(/nothing was deleted|safe to try/i);
    await waitFor(() => expect(button("Cancel")).toHaveFocus());
});

it("does not speak of a plan on a Free workspace", async () => {
    const alert = await failWith(lost(), null);
    expect(alert).toHaveTextContent(/reload.*was deleted/i);
    expect(alert).not.toHaveTextContent(/plan/);
});

it("takes Delete anyway back when its answer is lost", async () => {
    action
        .mockResolvedValueOnce({ error: "No record", planUnknown: true })
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce({ error: "Refused" });
    await openQuestion();
    await userEvent.click(button(/^Yes/));
    await userEvent.click(
        await screen.findByRole("button", { name: "Delete anyway" }),
    );
    expect(await screen.findByText(/we cannot tell/)).toBeInTheDocument();
    expect(
        screen.queryByRole("button", { name: "Delete anyway" }),
    ).not.toBeInTheDocument();

    await userEvent.click(button(/^Yes/));
    expect(action).toHaveBeenLastCalledWith("w1", false);
});

it("sends a double click once, and keeps the focus meanwhile", async () => {
    let answer: (result: { error: string }) => void = () => {};
    action.mockReturnValueOnce(
        new Promise((resolve) => {
            answer = resolve;
        }),
    );
    await openQuestion();
    await userEvent.dblClick(button(/^Yes/));
    const deleting = button("Deleting...");
    expect(deleting).toHaveFocus();
    await userEvent.keyboard("{Enter} {Escape}");
    await userEvent.click(button("Cancel"));
    expect(action).toHaveBeenCalledTimes(1);
    expect(deleting).toBeInTheDocument();
    // React ties unfinished transitions together, also across tests.
    answer({ error: "Refused" });
    await screen.findByText("Refused");
});

it("lets the redirect after a deletion through", async () => {
    // Next's router catches it further up; here it only has to get there.
    let caught: unknown;
    class Router extends Component<{ children: ReactNode }> {
        state = { done: false };
        static getDerivedStateFromError = () => ({ done: true });
        componentDidCatch(error: unknown) {
            caught = error;
        }
        render = () => (this.state.done ? "Gone" : this.props.children);
    }
    jest.spyOn(console, "error").mockImplementation(() => {});
    action.mockImplementationOnce(async () => redirect("/dashboard"));
    render(
        <Router>
            <DeleteWorkspaceButton workspaceId="w1" />
        </Router>,
    );
    await userEvent.click(button("Delete workspace"));
    await userEvent.click(button(/^Yes/));
    expect(await screen.findByText("Gone")).toBeInTheDocument();
    expect(caught).toHaveProperty(
        "digest",
        expect.stringContaining("/dashboard"),
    );
    expect(reportCallFailure).not.toHaveBeenCalled();
});
