/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { useOutboxTasks } from "@/features/pwa/hooks/use-outbox-tasks";
import { discardOutboxTask, retryRefusedTask } from "@/features/pwa/lib/outbox";
import { requestReplay } from "@/features/pwa/lib/worker-client";
import type { OutboxEntry } from "@/features/pwa/types";

import { RefusedTasks } from "./refused-tasks";
import { UnsentTaskCard } from "./unsent-task-card";

jest.mock("@/features/pwa/hooks/use-outbox-tasks", () => ({
    useOutboxTasks: jest.fn(),
}));
jest.mock("@/features/pwa/lib/outbox", () => ({
    discardOutboxTask: jest.fn(),
    retryRefusedTask: jest.fn(),
}));
jest.mock("@/features/pwa/lib/worker-client", () => ({
    requestReplay: jest.fn(),
}));

const waiting: OutboxEntry = {
    key: "k1",
    userId: "u1",
    workspaceId: "w1",
    task: { workspaceId: "w1", title: "Plan", description: "Line 1\nLine 2" },
    createdAt: 1,
    status: "pending",
};
const refused: OutboxEntry = {
    ...waiting,
    key: "k2",
    status: "rejected",
    error: "No permission.",
};

it("shows a refused task's reason and whole text, and sends it again", async () => {
    render(<UnsentTaskCard entry={refused} />);
    expect(screen.getByText(/No permission\./)).toBeInTheDocument();
    const text = screen.getByText(/Line 2/);
    expect(text).toHaveClass("whitespace-pre-wrap");
    expect(text).not.toHaveClass("line-clamp-2");

    await userEvent.click(screen.getByText("Retry"));
    expect(retryRefusedTask).toHaveBeenCalledWith("k2");
    expect(requestReplay).toHaveBeenCalledWith("u1");
    await userEvent.click(screen.getByText("Discard"));
    expect(discardOutboxTask).toHaveBeenCalledWith("k2");
});

it("offers no retry while a task is only waiting", () => {
    render(<UnsentTaskCard entry={waiting} />);
    expect(screen.getByText("Waiting for a connection")).toBeInTheDocument();
    expect(screen.queryByText("Retry")).not.toBeInTheDocument();
});

it("lists only refused tasks on the dashboard, from every workspace", () => {
    jest.mocked(useOutboxTasks).mockReturnValue([waiting, refused]);
    render(<RefusedTasks userId="u1" />);
    expect(useOutboxTasks).toHaveBeenCalledWith("u1");
    expect(screen.getAllByTestId("unsent-task-card")).toHaveLength(1);

    jest.mocked(useOutboxTasks).mockReturnValue([waiting]);
    const { container } = render(<RefusedTasks userId="u1" />);
    expect(container).toBeEmptyDOMElement();
});
