/**
 * @jest-environment jsdom
 */
import type {
    DndContextProps,
    DragEndEvent,
    DragOverEvent,
    DragStartEvent,
} from "@dnd-kit/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { moveTaskAction } from "@/features/task/actions/move-task";
import { KanbanBoard } from "@/features/task/components/kanban-board";
import { TASK_GONE, type TaskWithAssignee } from "@/features/task/types";
import type { TaskStatusValue } from "@/schemas/task";
import { mockDialogElement } from "@/test/dialog-element";
import { makeTask } from "@/test/factories";
import { emit } from "@/test/fake-live-stream";

jest.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("sonner", () => ({
    toast: Object.assign(jest.fn(), { error: jest.fn() }),
}));
jest.mock("@/lib/live-stream", () =>
    jest.requireActual("@/test/fake-live-stream"),
);
jest.mock("@/features/task/actions/move-task", () => ({
    moveTaskAction: jest.fn(),
}));
jest.mock("@/features/task/actions/create-task", () => ({}));
jest.mock("@/features/task/actions/update-task", () => ({}));
jest.mock("@/features/task/actions/delete-task", () => ({}));
jest.mock("@/features/task/actions/set-task-priority", () => ({}));
jest.mock("@/features/pwa/hooks/use-outbox-tasks", () => ({
    useOutboxTasks: () => [],
}));

// jsdom has no layout, so a pointer cannot drag. The real context still runs;
// the tests report the drags dnd-kit would.
let dnd: DndContextProps;
jest.mock("@dnd-kit/core", () => {
    const actual = jest.requireActual("@dnd-kit/core");
    return {
        ...actual,
        DndContext: (props: DndContextProps) => {
            dnd = props;
            return <actual.DndContext {...props} />;
        },
    };
});

beforeAll(mockDialogElement);

const A = makeTask({ id: "a", title: "Alpha", position: 1024 });
const B = makeTask({ id: "b", title: "Beta", position: 2048 });
const C = makeTask({
    id: "c",
    title: "Gamma",
    status: "IN_PROGRESS",
    position: 1024,
});

function board(props: { tasks?: TaskWithAssignee[]; canEdit?: boolean } = {}) {
    const { tasks = [A, B, C], canEdit = true } = props;
    return (
        <KanbanBoard
            initialTasks={tasks}
            workspaceId="w1"
            currentUserId="u1"
            members={[]}
            canEdit={canEdit}
        />
    );
}

const cards = (status: TaskStatusValue) =>
    within(screen.getByTestId(`kanban-column-${status}`))
        .queryAllByTestId("task-card")
        .map((card) => card.getAttribute("aria-label")?.slice(6));

/** Picks a card up and drops it on another card or column. */
async function drag(id: string, overId: string) {
    const active = { id, rect: { current: { translated: null } } };
    const over = { id: overId, rect: { top: 0, height: 100 } };
    await act(async () => dnd.onDragStart?.({ active } as DragStartEvent));
    await act(async () => dnd.onDragOver?.({ active, over } as DragOverEvent));
    await act(async () => dnd.onDragEnd?.({ active, over } as DragEndEvent));
}

describe("moving a card", () => {
    it("shows it in its new column before the server has answered", async () => {
        let answer!: (value: { success: true; data: TaskWithAssignee }) => void;
        jest.mocked(moveTaskAction).mockReturnValue(
            new Promise((resolve) => (answer = resolve)),
        );
        render(board());
        await drag("a", "DONE");
        expect(cards("DONE")).toEqual(["Alpha"]);
        expect(cards("TODO")).toEqual(["Beta"]);
        expect(moveTaskAction).toHaveBeenCalledWith({
            taskId: "a",
            userId: "u1",
            status: "DONE",
            position: expect.any(Number),
            aboveId: undefined,
            belowId: undefined,
        });
        await act(async () =>
            answer({ success: true, data: { ...A, status: "DONE" } }),
        );
        expect(cards("DONE")).toEqual(["Alpha"]);
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("orders cards within a column", async () => {
        jest.mocked(moveTaskAction).mockResolvedValue({
            success: true,
            data: { ...A, position: 3072 },
        });
        render(board());
        await drag("a", "b");
        expect(cards("TODO")).toEqual(["Beta", "Alpha"]);
        const [{ status, position }] = jest.mocked(moveTaskAction).mock
            .calls[0] as [{ status: string; position: number }];
        expect(status).toBe("TODO");
        expect(position).toBeGreaterThan(B.position);
    });

    it("names its neighbours and shows the cards that made room", async () => {
        const D = makeTask({ id: "d", title: "Delta", position: 2048.5 });
        jest.mocked(moveTaskAction).mockResolvedValue({
            success: true,
            data: { ...A, position: 3072 },
            shifted: [{ ...D, position: 4096 }],
        });
        render(board({ tasks: [A, B, D] }));
        await drag("a", "b");
        expect(moveTaskAction).toHaveBeenCalledWith(
            expect.objectContaining({ aboveId: "b", belowId: "d" }),
        );
        expect(cards("TODO")).toEqual(["Beta", "Alpha", "Delta"]);
    });

    it("puts it back and says why when the server refuses", async () => {
        jest.mocked(moveTaskAction).mockResolvedValue({
            success: false,
            error: "The card could not be moved.",
        });
        render(board());
        await drag("a", "DONE");
        expect(cards("TODO")).toEqual(["Alpha", "Beta"]);
        expect(cards("DONE")).toEqual([]);
        expect(toast.error).toHaveBeenCalledWith(
            "The card could not be moved.",
        );
    });

    it("takes it off the board when it no longer exists", async () => {
        jest.mocked(moveTaskAction).mockResolvedValue(TASK_GONE);
        render(board());
        await drag("a", "DONE");
        expect(screen.queryByLabelText("Task: Alpha")).toBeNull();
        expect(toast.error).toHaveBeenCalledWith(TASK_GONE.error);
    });

    it("sends nothing for a card dropped where it was", async () => {
        render(board());
        await drag("a", "a");
        expect(cards("TODO")).toEqual(["Alpha", "Beta"]);
        expect(moveTaskAction).not.toHaveBeenCalled();
    });

    it("sends nothing when the board is read-only", async () => {
        render(board({ canEdit: false }));
        await drag("a", "DONE");
        expect(cards("TODO")).toEqual(["Alpha", "Beta"]);
        expect(moveTaskAction).not.toHaveBeenCalled();
    });

    it("says so when a teammate deletes the card in mid-drag", async () => {
        render(board());
        const active = { id: "a", rect: { current: { translated: null } } };
        const over = { id: "DONE", rect: { top: 0, height: 100 } };
        await act(async () => dnd.onDragStart?.({ active } as DragStartEvent));
        await act(async () => emit("tasks", { tasks: [], removedIds: ["a"] }));
        await act(async () =>
            dnd.onDragEnd?.({ active, over } as DragEndEvent),
        );
        expect(toast.error).toHaveBeenCalledWith(TASK_GONE.error);
        expect(moveTaskAction).not.toHaveBeenCalled();
    });

    it("is announced by title and column, never by id", () => {
        render(board());
        const say = dnd.accessibility?.announcements;
        const active = { id: "a" } as DragStartEvent["active"];
        const at = (id: string) =>
            ({ id }) as NonNullable<DragEndEvent["over"]>;
        expect([
            say?.onDragStart({ active }),
            say?.onDragOver({ active, over: at("c") }),
            say?.onDragEnd({ active, over: at("DONE") }),
            say?.onDragEnd({ active, over: null }),
            say?.onDragCancel({ active, over: null }),
        ]).toEqual([
            "Picked up Alpha.",
            "Alpha is over Gamma in In progress.",
            "Alpha was dropped in Completed.",
            "Alpha was dropped outside the board and stays where it was.",
            "Moving Alpha was cancelled. It stays where it was.",
        ]);
    });
});

it("filters the cards, and clears the filter", async () => {
    render(board());
    await userEvent.type(screen.getByLabelText("Filter tasks"), "bet");
    expect(cards("TODO")).toEqual(["Beta"]);
    expect(cards("IN_PROGRESS")).toEqual([]);
    const column = screen.getByTestId("kanban-column-IN_PROGRESS");
    expect(column).toHaveTextContent("No task matches your search");
    expect(column).not.toHaveTextContent("Nothing here yet");
    expect(column).not.toHaveTextContent("add one above");
    await userEvent.click(screen.getByLabelText("Clear search query"));
    expect(cards("TODO")).toEqual(["Alpha", "Beta"]);
    expect(screen.queryByText("No task matches your search")).toBeNull();
});

it("ignores spaces around the search and leaves them in the field", async () => {
    render(board());
    const field = screen.getByLabelText("Filter tasks");
    await userEvent.type(field, "beta ");
    expect(cards("TODO")).toEqual(["Beta"]);
    expect(field).toHaveValue("beta ");
});

it("treats a search of only spaces as no search", async () => {
    jest.mocked(moveTaskAction).mockResolvedValue({
        success: true,
        data: { ...A, status: "DONE" },
    });
    render(board());
    await userEvent.type(screen.getByLabelText("Filter tasks"), "  ");
    expect(cards("TODO")).toEqual(["Alpha", "Beta"]);
    expect(screen.queryByText("No task matches your search")).toBeNull();
    await drag("a", "DONE");
    expect(cards("DONE")).toEqual(["Alpha"]);
});

it("opens the form for the column whose button was pressed", async () => {
    render(board());
    await userEvent.click(
        screen.getByRole("button", { name: "Add a task to In progress" }),
    );
    expect(
        within(screen.getByRole("dialog")).getByLabelText(/^Column/),
    ).toHaveValue("IN_PROGRESS");
});

it("opens a card in place", async () => {
    render(board());
    await userEvent.click(screen.getByLabelText("Task: Alpha"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Alpha")).toBeInTheDocument();
});

it("offers no way to add or edit to someone who can only read", () => {
    render(board({ tasks: [], canEdit: false }));
    expect(screen.getByText(/when members create them/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /task/i })).toBeNull();
});

it("does not call a card unavailable to someone who can only open it", async () => {
    render(board({ canEdit: false }));
    const card = screen.getByRole("article", { name: "Task: Alpha" });
    expect(card).not.toHaveAttribute("aria-disabled", "true");
    expect(card).toHaveProperty("tabIndex", 0);
    expect(card).toHaveAccessibleDescription(/enter/i);

    act(() => card.focus());
    await userEvent.keyboard(" ");
    expect(card).not.toHaveAttribute("aria-pressed");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Alpha")).toBeInTheDocument();
    expect(moveTaskAction).not.toHaveBeenCalled();
});

it("says so when the person's role changes", () => {
    const { rerender } = render(board());
    expect(toast).not.toHaveBeenCalled();
    rerender(board({ canEdit: false }));
    expect(toast).toHaveBeenCalledWith(
        expect.stringContaining("no longer edit"),
    );
    rerender(board());
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining("now edit"));
});
