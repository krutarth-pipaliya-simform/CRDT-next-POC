import type { Account, Profile } from "next-auth";

import { deletePasswordResetTokens } from "@/features/auth/lib/password-reset-tokens";
import { provenEmail } from "@/features/auth/lib/provider-email";
import {
    UNKNOWN_EMAIL_ERROR,
    UNPROVEN_EMAIL_ERROR,
} from "@/features/auth/lib/provider-email-error";
import { revokeUnprovenAccess } from "@/features/auth/lib/revoke-access";
import { db } from "@/lib/db";
import { normalizeEmail } from "@/schemas/auth";

/**
 * Hands an account whose address was never verified to the person who has just
 * proved, through Google or GitHub, that the address is theirs. Whoever set it
 * up may be a stranger waiting for exactly this, so nothing of theirs stays: the
 * password, sessions, emailed links, other linked sign-ins and notification
 * subscriptions. `keep` is the sign-in that gave the proof, when it is linked
 * already.
 *
 * Call it only for an account just read as unverified, with the session version
 * from that read. A password reset or an opened verification link verifies the
 * address and raises the version, so if either came first this does nothing.
 * After a reset the password is the inbox owner's; after a verification link it
 * is still the one the account was registered with, which may be a stranger's.
 * A password changed by an open session in the meantime does not stop this.
 * Links go first, the order in which redeeming one takes its locks, so the two
 * cannot deadlock.
 */
export async function claimUnverifiedAccount(
    {
        id,
        email,
        sessionVersion,
    }: { id: string; email: string; sessionVersion: number },
    keep?: Pick<Account, "provider" | "providerAccountId">,
): Promise<void> {
    await db.$transaction(async (tx) => {
        await deletePasswordResetTokens(email, tx);
        await tx.verificationToken.deleteMany({ where: { identifier: email } });

        const claimed = await tx.user.updateMany({
            where: {
                id,
                email,
                OR: [{ sessionVersion }, { emailVerified: null }],
            },
            data: {
                emailVerified: new Date(),
                password: null,
                sessionVersion: { increment: 1 },
            },
        });
        if (claimed.count === 0) return;

        // Without a linked sign-in nobody ever got in, so the name is what the
        // registrant typed. `fillProfile` puts the provider's in its place.
        await tx.user.updateMany({
            where: { id, accounts: { none: {} } },
            data: { name: null, image: null },
        });
        await revokeUnprovenAccess(id, tx, keep);
    });
}

/** Gives an account without a name the one its new sign-in came with. */
export async function fillProfile(
    userId: string,
    { name, image }: { name?: string | null; image?: string | null },
): Promise<void> {
    await db.user.updateMany({
        where: { id: userId, name: null },
        data: { name, image },
    });
}

/**
 * Decides on a Google or GitHub sign-in before Auth.js looks for an account:
 * true, or the page to show instead. A sign-in that is not linked yet is joined
 * to an account by address alone, so the provider must have verified it.
 */
export async function admitProviderSignIn(
    account: Pick<Account, "provider" | "providerAccountId">,
    profile: Profile | undefined,
): Promise<true | string> {
    const { provider, providerAccountId } = account;
    const email = provenEmail(profile);
    const linked = await db.account.findUnique({
        where: {
            provider_providerAccountId: { provider, providerAccountId },
        },
        select: {
            user: {
                select: {
                    id: true,
                    email: true,
                    emailVerified: true,
                    sessionVersion: true,
                },
            },
        },
    });
    if (!linked) {
        if (email !== null) return true;
        const error = profile?.email_unavailable
            ? UNKNOWN_EMAIL_ERROR
            : UNPROVEN_EMAIL_ERROR;
        return `/login?error=${error}`;
    }

    // Linked before linking claimed the account: a stranger's password may
    // still be waiting for the address to be verified.
    const { user } = linked;
    if (
        user.email &&
        !user.emailVerified &&
        normalizeEmail(user.email) === email
    ) {
        await claimUnverifiedAccount({ ...user, email: user.email }, account);
    }
    return true;
}
