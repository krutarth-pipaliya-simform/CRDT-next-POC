import type { Prisma } from "@prisma/client";

/** What the board needs to know about an assignee. */
export const taskAssigneeInclude = {
    assignee: {
        include: {
            user: {
                select: { id: true, name: true, email: true, image: true },
            },
        },
    },
} satisfies Prisma.TaskInclude;
