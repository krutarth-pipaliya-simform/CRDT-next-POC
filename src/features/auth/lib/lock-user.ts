import type { Prisma } from "@prisma/client";

/**
 * Locks the user's row until the transaction ends, and says whether their
 * session version is still `sessionVersion`. For a write that must not outlive
 * the session that asks for it: a session check a moment before is not enough,
 * because a new password or a proven address can end that session in between.
 * The other side raises the version in the same transaction that cleans up, so
 * either it waits and then removes what was written here, or this sees the new
 * version.
 *
 * Call it first, in a `ReadCommitted` transaction: a stricter level would not
 * see what the lock waited for. NO KEY leaves inserts that refer to the user
 * alone.
 */
export async function lockUserAtVersion(
    tx: Pick<Prisma.TransactionClient, "$queryRaw">,
    userId: string,
    sessionVersion: number,
): Promise<boolean> {
    const rows = await tx.$queryRaw<{ sessionVersion: number }[]>`
        SELECT "sessionVersion" FROM "User"
        WHERE "id" = ${userId}
        FOR NO KEY UPDATE`;
    return rows[0]?.sessionVersion === sessionVersion;
}
