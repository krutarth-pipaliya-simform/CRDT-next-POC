/**
 * @jest-environment jsdom
 */
import { useState } from "react";
import type { TaskPriority } from "@prisma/client";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { makeTask } from "@/test/factories";

import { setTaskPriorityAction } from "../actions/set-task-priority";
import { TASK_GONE, TASK_OTHER_USER } from "../types";
import { PriorityBadge } from "./priority-badge";

jest.mock("../actions/set-task-priority", () => ({
    setTaskPriorityAction: jest.fn(),
}));

const action = jest.mocked(setTaskPriorityAction);
type Answer = Awaited<ReturnType<typeof setTaskPriorityAction>>;

let saved: TaskPriority;
let answers: ((answer?: Answer) => Promise<void>)[];
const sent = () =>
    action.mock.calls.map(
        ([input]) => (input as { priority: string }).priority,
    );

beforeEach(() => {
    jest.useFakeTimers();
    saved = "LOW";
    answers = [];
    action.mockImplementation((input) => {
        const { priority } = input as { priority: TaskPriority };
        return new Promise((resolve) => {
            answers.push((answer) =>
                act(async () => {
                    if (!answer) saved = priority;
                    resolve(
                        answer ?? {
                            success: true,
                            data: makeTask({ priority }),
                        },
                    );
                }),
            );
        });
    });
});
afterEach(() => jest.useRealTimers());

function Harness({ onTaskDeleted }: { onTaskDeleted?: () => void }) {
    const [task, setTask] = useState(makeTask({ priority: "LOW" }));
    return (
        <PriorityBadge
            taskId="t1"
            currentUserId="u1"
            priority={task.priority}
            canEdit
            onTaskUpdated={setTask}
            onTaskDeleted={onTaskDeleted}
        />
    );
}

const click = (times: number) => {
    for (let i = 0; i < times; i += 1)
        fireEvent.click(screen.getByRole("button"));
};
const pause = () => act(() => jest.advanceTimersByTimeAsync(500));

it("saves only where the clicking stopped", async () => {
    render(<Harness />);
    click(3);
    await pause();
    expect(sent()).toEqual(["URGENT"]);
    await answers[0]();
    click(4);
    await pause();
    expect(sent()).toEqual(["URGENT"]);
});

it("goes back to the first value when that is chosen during a save", async () => {
    render(<Harness />);
    click(1);
    await pause();
    click(3);
    await pause();
    expect(screen.getByRole("button")).toHaveTextContent("Low");

    await answers[0]();
    expect(sent()).toEqual(["MEDIUM", "LOW"]);
    expect(screen.getByRole("button")).toHaveTextContent("Low");
    await answers[1]();
    expect(saved).toBe("LOW");
    expect(screen.getByRole("button")).toHaveTextContent("Low");
});

it("sends one save at a time, and skips what was chosen in between", async () => {
    render(<Harness />);
    for (let i = 0; i < 3; i += 1) {
        click(1);
        await pause();
    }
    expect(sent()).toEqual(["MEDIUM"]);
    await answers[0]();
    expect(sent()).toEqual(["MEDIUM", "URGENT"]);
});

it("saves the last choice even when the save before it failed", async () => {
    render(<Harness />);
    click(1);
    await pause();
    click(3);
    await pause();
    // It may have been saved all the same: the answer was lost.
    await answers[0]({ success: false, error: "No luck" });
    expect(sent()).toEqual(["MEDIUM", "LOW"]);
});

it("saves the first value again after a save whose answer was lost", async () => {
    render(<Harness />);
    click(1);
    await pause();
    await answers[0]({ success: false, error: "No luck" });
    expect(screen.getByRole("button")).toHaveTextContent("Low");
    // The server may have Medium, whatever the card still says.
    click(4);
    await pause();
    expect(sent()).toEqual(["MEDIUM", "LOW"]);

    // Answered, so the card can be trusted again.
    await answers[1]();
    click(4);
    await pause();
    expect(sent()).toEqual(["MEDIUM", "LOW"]);
});

it("doubts the value it just saved when the next answer is lost", async () => {
    render(<Harness />);
    click(1);
    await pause();
    click(1);
    await pause();
    await answers[0]();
    // High may have been saved although the card goes back to Medium.
    await answers[1]({ success: false, error: "No luck" });
    expect(screen.getByRole("button")).toHaveTextContent("Medium");
    click(4);
    await pause();
    expect(sent()).toEqual(["MEDIUM", "HIGH", "MEDIUM"]);
});

it("trusts a new value from the board after a lost answer", async () => {
    const props = { taskId: "t1", currentUserId: "u1", canEdit: true };
    const { rerender } = render(<PriorityBadge {...props} priority="LOW" />);
    click(1);
    await pause();
    await answers[0]({ success: false, error: "No luck" });
    rerender(<PriorityBadge {...props} priority="MEDIUM" />);
    click(4);
    await pause();
    expect(sent()).toEqual(["MEDIUM"]);
});

it("stops once the task is gone", async () => {
    const onTaskDeleted = jest.fn();
    render(<Harness onTaskDeleted={onTaskDeleted} />);
    click(1);
    await pause();
    click(1);
    await pause();
    await answers[0](TASK_GONE);
    expect(onTaskDeleted).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(["MEDIUM"]);
});

it("still saves the last choice after the card is gone from the page", async () => {
    const { unmount } = render(<Harness />);
    click(1);
    await pause();
    click(1);
    unmount();
    await answers[0]();
    expect(sent()).toEqual(["MEDIUM", "HIGH"]);
});

it("sends no second choice once someone else is logged in", async () => {
    render(<Harness />);
    click(1);
    await pause();
    click(1);
    await pause();
    await answers[0](TASK_OTHER_USER);
    expect(sent()).toEqual(["MEDIUM"]);
    expect(action.mock.calls[0][0]).toMatchObject({ userId: "u1" });
    expect(screen.getByRole("button")).toHaveTextContent("Low");
});
