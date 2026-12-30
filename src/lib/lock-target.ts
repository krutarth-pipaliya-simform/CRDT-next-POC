import type { Prisma } from "@prisma/client";

import "server-only";

/** A task or document that a notification or an activity event is about. */
export interface EventTarget {
    kind: "task" | "document";
    id: string;
}

/**
 * Whether the target is still there. Locks its row until `tx` ends, so a
 * delete waits for what `tx` writes about it and then removes that too.
 *
 * Write those rows first: that locks the workspace, and deleting a workspace
 * takes the two locks in the same order.
 */
export async function lockTarget(
    tx: Prisma.TransactionClient,
    { kind, id }: EventTarget,
): Promise<boolean> {
    const rows =
        kind === "document"
            ? await tx.$queryRaw<
                  unknown[]
              >`SELECT 1 FROM "Document" WHERE "id" = ${id} FOR KEY SHARE`
            : await tx.$queryRaw<
                  unknown[]
              >`SELECT 1 FROM "Task" WHERE "id" = ${id} FOR KEY SHARE`;
    return rows.length > 0;
}
