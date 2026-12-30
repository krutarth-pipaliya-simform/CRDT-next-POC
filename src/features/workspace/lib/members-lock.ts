import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

import "server-only";

/**
 * Runs a write that depends on who is an admin while no other such write in
 * the workspace can run: removing, leaving, changing a role, making an invite
 * link, saving the settings and deleting the workspace. Read the caller's row
 * again inside `write`, and take every other lock after this one.
 *
 * They queue instead of failing on a conflict, so an admin who keeps making
 * links cannot block their own removal. It must stay `ReadCommitted`: a
 * stricter level would keep the view from before the wait and miss a link made
 * during it. Keep `write` to queries; notify and publish after it returns.
 */
export function withMembersLock<T>(
    workspaceId: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { maxWait?: number; timeout?: number } = {},
): Promise<T> {
    return db.$transaction(
        async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`members:${workspaceId}`}))`;
            return write(tx);
        },
        {
            ...options,
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        },
    );
}
