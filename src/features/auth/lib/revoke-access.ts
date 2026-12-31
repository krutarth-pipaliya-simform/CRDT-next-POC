import type { Prisma } from "@prisma/client";

/**
 * Ends the access an unverified account may have given a stranger besides its
 * password and sessions: linked Google and GitHub sign-ins (all but `keep`) and
 * browsers subscribed to notifications. For the moment someone proves that the
 * address is theirs, inside that transaction and after its user row.
 */
export async function revokeUnprovenAccess(
    userId: string,
    client: Pick<Prisma.TransactionClient, "account" | "pushSubscription">,
    keep?: { provider: string; providerAccountId: string },
): Promise<void> {
    await client.account.deleteMany({
        where: {
            userId,
            NOT: keep && {
                provider: keep.provider,
                providerAccountId: keep.providerAccountId,
            },
        },
    });
    await client.pushSubscription.deleteMany({ where: { userId } });
}
