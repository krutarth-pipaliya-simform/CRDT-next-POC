import "server-only";

import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

/**
 * Runs `run` while holding the document's row lock, so everything that reads
 * `content` and writes it back does so one at a time: the second of two
 * simultaneous saves reads what the first one committed. Resolves to null,
 * without calling `run`, if the document does not exist in the workspace.
 */
export async function withLockedDocument<T>(
    { id, workspaceId }: { id: string; workspaceId: string },
    run: (
        tx: Prisma.TransactionClient,
        document: { content: Uint8Array | null },
    ) => Promise<T>,
): Promise<T | null> {
    return db.$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
            // A separate statement: under READ COMMITTED it sees what the
            // previous lock holder committed.
            const document = await tx.document.findFirst({
                where: { id, workspaceId },
                select: { content: true },
            });
            return document ? run(tx, document) : null;
        },
        { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 10_000 },
    );
}
