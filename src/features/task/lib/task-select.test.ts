import {
    taskAssigneeInclude,
    toBoardTask,
} from "@/features/task/lib/task-select";
import { makeTask } from "@/test/factories";

describe("toBoardTask", () => {
    it("labels an unnamed assignee and never asks for their email", () => {
        const task = toBoardTask({
            ...makeTask({ assigneeId: "m1" }),
            assignee: {
                id: "m1",
                userId: "user-1234",
                user: { id: "user-1234", name: null, image: null },
            },
        });
        expect(task.assignee?.user.name).toBe("Unnamed member 1234");
        expect(JSON.stringify(taskAssigneeInclude)).not.toContain("email");
    });

    it("keeps an unassigned task unassigned", () => {
        expect(toBoardTask(makeTask()).assignee).toBeNull();
    });
});
