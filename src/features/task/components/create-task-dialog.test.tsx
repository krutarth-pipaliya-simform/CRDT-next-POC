/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { queueTask } from "@/features/pwa/lib/outbox";
import {
    canQueueOffline,
    requestReplay,
} from "@/features/pwa/lib/worker-client";
import { makeTask } from "@/test/factories";

import { createTaskAction } from "../actions/create-task";
import { CreateTaskDialog } from "./create-task-dialog";

jest.mock("../actions/create-task", () => ({ createTaskAction: jest.fn() }));
jest.mock("@/features/pwa/lib/outbox", () => ({ queueTask: jest.fn() }));
jest.mock("@/features/pwa/lib/worker-client", () => ({
    canQueueOffline: jest.fn(),
    requestReplay: jest.fn().mockResolvedValue(undefined),
}));

const action = jest.mocked(createTaskAction);
const queue = jest.mocked(queueTask);

beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
    // As on a plain-HTTP origin, where creating a task must work too.
    Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        value: {
            getRandomValues: (bytes: Uint8Array) => bytes.fill(++keys),
        },
    });
});

let keys = 0;
const onOpenChange = jest.fn();
const onTaskCreated = jest.fn();

function setup() {
    render(
        <CreateTaskDialog
            workspaceId="w1"
            currentUserId="u1"
            members={[]}
            open
            onOpenChange={onOpenChange}
            onTaskCreated={onTaskCreated}
        />,
    );
}

async function submit(title?: string) {
    if (title) await userEvent.type(screen.getByLabelText("Task title"), title);
    // By text: a role query computes styles for the whole dialog, which is
    // slow enough in jsdom to time out on a busy machine.
    await userEvent.click(screen.getByText("Create task"));
}

beforeEach(() => {
    jest.mocked(canQueueOffline).mockResolvedValue(true);
    jest.mocked(requestReplay).mockResolvedValue(undefined);
});

it("keeps the task offline under the key the lost request carried", async () => {
    action.mockRejectedValue(new TypeError("Failed to fetch"));
    queue.mockImplementation(async (userId, input) => ({
        success: true,
        data: {
            key: input.clientKey,
            userId,
            workspaceId: "w1",
            task: input,
            createdAt: 1,
            status: "pending",
        },
    }));
    setup();
    await submit("Plan");

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(queue).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ title: "Plan", workspaceId: "w1" }),
    );
    expect(action).toHaveBeenCalledWith({
        ...queue.mock.calls[0][1],
        userId: "u1",
    });
    expect(requestReplay).toHaveBeenCalledWith("u1");
    expect(onTaskCreated).not.toHaveBeenCalled();
});

it("keeps the text after a failure, and the key only for the same text", async () => {
    action.mockResolvedValue({ success: false, error: "Not today" });
    setup();
    await submit("Plan");
    expect(await screen.findByText("Not today")).toBeInTheDocument();
    expect(screen.getByLabelText("Task title")).toHaveValue("Plan");

    await submit();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    action.mockResolvedValue({ success: true, data: makeTask() });
    await submit(" B");
    await waitFor(() => expect(onTaskCreated).toHaveBeenCalled());

    const sent = action.mock.calls.map(([input]) => input);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toMatchObject({ title: "Plan B" });
    expect(sent[2]).not.toMatchObject({
        clientKey: Object(sent[0]).clientKey,
    });
    expect(queue).not.toHaveBeenCalled();
});

it("does not promise to keep a task without a worker to send it", async () => {
    action.mockRejectedValue(new TypeError("Failed to fetch"));
    jest.mocked(canQueueOffline).mockResolvedValue(false);
    setup();
    await submit("Plan");
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(screen.getByLabelText("Task title")).toHaveValue("Plan");
    expect(queue).not.toHaveBeenCalled();
});

it("does not queue after a server error", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    action.mockRejectedValue(new Error("500"));
    setup();
    await submit("Plan");
    expect(await screen.findByText(/server problem/)).toBeInTheDocument();
    expect(queue).not.toHaveBeenCalled();
    log.mockRestore();
});

it("keeps the chosen column and priority on show after a failure", async () => {
    action.mockResolvedValue({ success: false, error: "Not today" });
    setup();
    await userEvent.selectOptions(screen.getByLabelText("Column"), "REVIEW");
    await userEvent.selectOptions(screen.getByLabelText("Priority"), "HIGH");
    await submit("Plan");
    await screen.findByText("Not today");
    expect(screen.getByLabelText("Column")).toHaveValue("REVIEW");
    expect(screen.getByLabelText("Priority")).toHaveValue("HIGH");
});

it("opens empty after Cancel, even when the last attempt failed", async () => {
    action.mockResolvedValue({ success: false, error: "Not today" });
    const dialog = (open: boolean) => (
        <CreateTaskDialog
            workspaceId="w1"
            currentUserId="u1"
            members={[]}
            open={open}
            onOpenChange={onOpenChange}
        />
    );
    const { rerender } = render(dialog(true));
    await userEvent.selectOptions(screen.getByLabelText("Priority"), "HIGH");
    await submit("Plan");
    await screen.findByText("Not today");

    rerender(dialog(false));
    rerender(dialog(true));
    expect(screen.getByLabelText("Task title")).toHaveValue("");
    expect(screen.getByLabelText("Priority")).toHaveValue("MEDIUM");
    expect(screen.queryByText("Not today")).not.toBeInTheDocument();
});
