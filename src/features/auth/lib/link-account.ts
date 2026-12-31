import type { AdapterAccount } from "next-auth/adapters";

import { lockUserAtVersion } from "@/features/auth/lib/lock-user";
import { notedVersion } from "@/features/auth/lib/session-check";
import { db } from "@/lib/db";

/**
 * Stores a new Google or GitHub link, but only while the account is as it was
 * when this request found out whose it is. Auth.js reads the session (or looks
 * up the address) first and links later. If the owner proves the address in
 * between, a stranger's link would otherwise land on the cleaned-up account and
 * stay there. The error ends the sign-in; trying again starts afresh.
 */
export async function linkProviderAccount(
    account: AdapterAccount,
): Promise<void> {
    const version = notedVersion(account.userId);
    await db.$transaction(
        async (tx) => {
            if (
                version === undefined ||
                !(await lockUserAtVersion(tx, account.userId, version))
            ) {
                throw new Error("The account changed during this sign-in");
            }
            await tx.account.create({ data: account });
        },
        { isolationLevel: "ReadCommitted" },
    );
}
