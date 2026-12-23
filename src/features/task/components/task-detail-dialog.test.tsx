/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

import { updateTaskAction } from "@/features/task/actions/update-task";
import { TaskDetailDialog } from "@/features/task/components/task-detail-dialog";
import { makeTask } from "@/test/factories";

jest.mock("@/features/task/actions/update-task", () => ({
    updateTaskAction: jest.fn(),
}));
jest.mock("@/features/task/actions/delete-task", () => ({
    deleteTaskAction: jest.fn(),
}));

const update = jest.mocked(updateTaskAction);
const unshowable = new Date("2206-06-01T00:00:00.000Z");
const normal = new Date("2026-12-22T00:00:00.000Z");

beforeAll(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal ??= function () {
        this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function () {
        this.open = false;
    };
});
beforeEach(() => {
    update.mockReset().mockResolvedValue({ success: false, error: "stop" });
});

function open(dueDate: Date | null) {
    render(
        <TaskDetailDialog
            task={makeTask({ dueDate })}
            members={[]}
            open
            canEdit
            onOpenChange={() => {}}
        />,
    );
}

/** The `dueDate` that saving sends; undefined when it sends none. */
async function savedDueDate() {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });
    const sent = update.mock.calls[0]?.[0];
    if (!(sent instanceof FormData)) throw new Error("nothing was saved");
    return sent.get("dueDate") ?? undefined;
}

const setDate = (value: string) =>
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value } });

describe("TaskDetailDialog due date", () => {
    it.each([
        ["a date the field cannot show", unshowable],
        ["a normal date", normal],
        // Prisma cannot read a year past 9999, so it arrives as no date.
        ["a date that did not reach the browser", null],
    ])("leaves %s alone when another field is edited", async (_name, date) => {
        open(date);
        fireEvent.change(screen.getByLabelText("Task title"), {
            target: { value: "Renamed" },
        });
        expect(await savedDueDate()).toBeUndefined();
    });

    it("saves a new date over one the field cannot show", async () => {
        open(unshowable);
        setDate("2027-06-01");
        expect(await savedDueDate()).toBe("2027-06-01");
    });

    it("clears a date that did not reach the browser once one was typed", async () => {
        open(null);
        setDate("2027-06-01");
        setDate("");
        expect(await savedDueDate()).toBe("");
    });

    it("clears a normal date", async () => {
        open(normal);
        setDate("");
        expect(await savedDueDate()).toBe("");
    });

    it("names a date the field cannot show, and removes it on request", async () => {
        open(unshowable);
        expect(screen.getByText(/Jun 1, 2206/)).toBeInTheDocument();
        const remove = screen.getByRole("button", { name: "Remove date" });
        expect(remove).toHaveAccessibleDescription(/Saved as Jun 1, 2206/);
        fireEvent.click(remove);
        expect(
            screen.getByRole("button", { name: "Keep date" }),
        ).toHaveAccessibleDescription(/will be removed when you save/);
        expect(await savedDueDate()).toBe("");
    });

    it("takes the removal back", async () => {
        open(unshowable);
        fireEvent.click(screen.getByRole("button", { name: "Remove date" }));
        fireEvent.click(screen.getByRole("button", { name: "Keep date" }));
        expect(await savedDueDate()).toBeUndefined();
    });
});
