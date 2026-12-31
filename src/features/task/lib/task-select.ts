import type { Prisma } from "@prisma/client";

import { personLabel } from "@/lib/person-label";

import type { TaskWithAssignee } from "../types";

/**
 * What the board needs to know about an assignee. The board is shown to
 * guests of a public workspace too, so no email address is ever selected.
 */
export const taskAssigneeInclude = {
    assignee: {
        select: {
            id: true,
            userId: true,
            user: { select: { id: true, name: true, image: true } },
        },
    },
} satisfies Prisma.TaskInclude;

export type TaskRow = Prisma.TaskGetPayload<{
    include: typeof taskAssigneeInclude;
}>;

/** A task row as the board receives it, with the assignee's name filled in. */
export function toBoardTask(row: TaskRow): TaskWithAssignee {
    const { assignee } = row;
    return {
        ...row,
        assignee: assignee && {
            ...assignee,
            user: { ...assignee.user, name: personLabel(assignee.user) },
        },
    };
}
