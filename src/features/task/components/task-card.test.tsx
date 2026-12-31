/**
 * @jest-environment ./jest.timezone-environment.mjs
 */
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

import { TaskCard } from "@/features/task/components/task-card";
import { makeTask } from "@/test/factories";

declare const setTimeZone: (zone: string) => void;

jest.mock("@/features/task/components/priority-badge", () => ({
    PriorityBadge: () => null,
}));

const task = makeTask({ dueDate: new Date("2026-12-22T00:00:00.000Z") });

describe("TaskCard due date", () => {
    afterEach(() => jest.useRealTimers());

    it.each(["UTC", "America/Los_Angeles", "Asia/Kolkata"])(
        "shows the chosen day, and overdue only the day after, in %s",
        (zone) => {
            setTimeZone(zone);
            // Local noon on Dec 22, then on Dec 23.
            jest.useFakeTimers({ now: new Date(2026, 11, 22, 12) });
            const { unmount } = render(
                <TaskCard currentUserId="u1" task={task} />,
            );
            expect(screen.getByTitle("Due")).toHaveTextContent(
                "Due Dec 22, 2026",
            );
            unmount();

            jest.setSystemTime(new Date(2026, 11, 23, 12));
            render(<TaskCard currentUserId="u1" task={task} />);
            expect(screen.getByTitle("Overdue")).toHaveTextContent(
                "Overdue Dec 22, 2026",
            );
        },
    );

    it("never marks a finished task overdue", () => {
        jest.useFakeTimers({ now: new Date("2027-01-15T12:00:00.000Z") });
        render(
            <TaskCard currentUserId="u1" task={{ ...task, status: "DONE" }} />,
        );
        expect(screen.getByTitle("Due")).toBeInTheDocument();
    });

    it("leaves overdue out of the server HTML, which cannot know the zone", () => {
        jest.useFakeTimers({ now: new Date("2027-01-15T12:00:00.000Z") });
        const html = renderToString(
            <TaskCard currentUserId="u1" task={task} />,
        );
        expect(html).toContain("Dec 22, 2026");
        expect(html).not.toContain("Overdue");
    });
});
