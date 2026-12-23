/**
 * @jest-environment jsdom
 */
import { useEffect, useState } from "react";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { makeTask } from "@/test/factories";

import { deleteTaskAction } from "../actions/delete-task";
import { updateTaskAction } from "../actions/update-task";
import { TASK_GONE, type TaskWithAssignee } from "../types";
import { TaskDetailDialog } from "./task-detail-dialog";

jest.mock("../actions/update-task", () => ({ updateTaskAction: jest.fn() }));
jest.mock("../actions/delete-task", () => ({ deleteTaskAction: jest.fn() }));

const update = jest.mocked(updateTaskAction);
const remove = jest.mocked(deleteTaskAction);
const onOpenChange = jest.fn();
const onTaskDeleted = jest.fn();

beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

/** What a live update does: hands the open dialog a newer task. */
let receive: (task: TaskWithAssignee) => void = () => {};

function Harness({
    isDeleted = false,
    canEdit = true,
}: {
    isDeleted?: boolean;
    canEdit?: boolean;
}) {
    const [task, setTask] = useState(makeTask({ description: "Old text" }));
    useEffect(() => {
        receive = setTask;
    }, []);
    return (
        <TaskDetailDialog
            task={task}
            members={[]}
            open
            canEdit={canEdit}
            isDeleted={isDeleted}
            onOpenChange={onOpenChange}
            onTaskUpdated={setTask}
            onTaskDeleted={onTaskDeleted}
        />
    );
}

const title = () => screen.getByLabelText("Task title");
const description = () => screen.getByLabelText("Description");
const save = () => userEvent.click(screen.getByText("Save changes"));
async function type(field: HTMLElement, text: string) {
    await userEvent.clear(field);
    await userEvent.type(field, text);
}

beforeEach(() => {
    jest.clearAllMocks();
    update.mockImplementation(async () => ({
        success: true,
        data: makeTask(),
    }));
});

it("sends only the changed field, with what it said before", async () => {
    render(<Harness />);
    await type(description(), "New text");
    await save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(update).toHaveBeenCalledWith({
        taskId: "t1",
        description: "New text",
        base: { description: "Old text" },
    });
});

it("closes without a request when nothing changed", async () => {
    render(<Harness />);
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("shows a teammate's edit in fields this person left alone", async () => {
    render(<Harness />);
    await type(description(), "Mine");
    act(() => receive(makeTask({ title: "Theirs", description: "Old text" })));
    expect(title()).toHaveValue("Theirs");
    expect(description()).toHaveValue("Mine");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("warns when the same field changed, and can take the other version", async () => {
    render(<Harness />);
    await type(description(), "Mine");
    act(() => receive(makeTask({ description: "Theirs" })));
    expect(screen.getByRole("alert")).toHaveTextContent("is now “Theirs”");
    expect(description()).toHaveValue("Mine");

    await userEvent.click(screen.getByText(/Use theirs/));
    expect(description()).toHaveValue("Theirs");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps the text when a save is refused, and replaces theirs on the next", async () => {
    update.mockResolvedValueOnce({
        success: false,
        code: "CONFLICT",
        error: "Changed",
        fields: ["description"],
        current: makeTask({ description: "Theirs" }),
    });
    render(<Harness />);
    await type(description(), "Mine");
    await save();
    expect(await screen.findByText(/Not saved yet/)).toBeInTheDocument();
    expect(description()).toHaveValue("Mine");
    expect(onOpenChange).not.toHaveBeenCalled();

    await save();
    expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({
            description: "Mine",
            base: { description: "Theirs" },
        }),
    );
});

it("keeps the text to copy when the task was deleted meanwhile", async () => {
    const { rerender } = render(<Harness />);
    await type(description(), "Mine");
    rerender(<Harness isDeleted />);
    expect(screen.getByRole("alert")).toHaveTextContent("was deleted");
    expect(description()).toHaveValue("Mine");
    expect(screen.queryByText("Save changes")).not.toBeInTheDocument();
});

it("keeps the text to copy when the person may no longer edit", async () => {
    const { rerender } = render(<Harness />);
    await type(description(), "Mine");
    rerender(<Harness canEdit={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Your role changed");
    expect(description()).toHaveValue("Mine");
    expect(description()).toHaveAttribute("readonly");
    // Untouched fields are read-only values, as for any guest.
    expect(screen.queryByLabelText("Task title")).not.toBeInTheDocument();
    expect(screen.queryByText("Save changes")).not.toBeInTheDocument();
    fireEvent.submit(description().closest("form")!);
    expect(update).not.toHaveBeenCalled();

    // Promoted again: the draft can be saved after all.
    rerender(<Harness />);
    await save();
    expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ description: "Mine" }),
    );
});

it("says nothing about a role when nothing was typed", () => {
    const { rerender } = render(<Harness />);
    rerender(<Harness canEdit={false} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("treats deleting an already deleted task as done", async () => {
    remove.mockResolvedValue(TASK_GONE);
    render(<Harness />);
    await userEvent.click(screen.getByText("Delete"));
    await userEvent.click(screen.getByText("Delete task"));
    await waitFor(() => expect(onTaskDeleted).toHaveBeenCalledWith("t1"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("says in the dialog why a delete failed", async () => {
    remove.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Harness />);
    await userEvent.click(screen.getByText("Delete"));
    await userEvent.click(screen.getByText("Delete task"));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
});

it("does not close while a save is running", async () => {
    let answer: (value: Awaited<ReturnType<typeof update>>) => void = () => {};
    update.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<Harness />);
    await type(description(), "Mine");
    await save();
    await userEvent.click(screen.getByLabelText("Close dialog"));
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => answer({ success: false, error: "No luck" }));
    expect(screen.getByText("No luck")).toBeInTheDocument();
    expect(description()).toHaveValue("Mine");
});
