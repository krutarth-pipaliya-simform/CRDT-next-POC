import crypto from "crypto";

import { findUserByEmail } from "@/features/auth/lib/find-user";
import { revokeUnprovenAccess } from "@/features/auth/lib/revoke-access";
import { db } from "@/lib/db";

/** Marks a verification token that was used; what follows is its address. */
const USED_IDENTIFIER_PREFIX = "verified:";

export async function generateVerificationToken(email: string) {
    const token = crypto.randomBytes(32).toString("hex");
    // 24 hours expiry
    const expires = new Date(new Date().getTime() + 24 * 60 * 60 * 1000);

    // Remove any existing tokens for this email to invalidate old ones
    await db.verificationToken.deleteMany({
        where: { identifier: email },
    });

    const verificationToken = await db.verificationToken.create({
        data: {
            identifier: email,
            token,
            expires,
        },
    });

    return verificationToken;
}

type VerifyTokenResult =
    { success: string; error?: never } | { error: string; success?: never };

/**
 * Uses a verification link. A used token stays behind under another identifier,
 * so that opening the link again (a reload, or after a mail scanner) can say
 * that the address is verified. That is all a used token does: it never writes,
 * and the lookups for a resend do not see it.
 *
 * The token is claimed with a conditional update, before the user row (the
 * order in which a password reset takes its locks). Of two opens at once one
 * claims it, and the other waits, then reads it as used.
 *
 * If this is what proves the address, sessions, linked Google and GitHub
 * sign-ins and notification subscriptions from before are removed: a stranger
 * may have set the account up. The password stays, because an ordinary new user
 * has just chosen it and logs in with it next.
 */
export async function verifyToken(token: string): Promise<VerifyTokenResult> {
    return db.$transaction(async (tx) => {
        const find = () =>
            tx.verificationToken.findUnique({ where: { token } });

        let record = await find();
        if (record && !record.identifier.startsWith(USED_IDENTIFIER_PREFIX)) {
            if (record.expires < new Date()) {
                return { error: "Token has expired!" };
            }

            const email = record.identifier;
            const user = await findUserByEmail(email, tx);
            if (!user) {
                return { error: "User not found!" };
            }

            const claimed = await tx.verificationToken.updateMany({
                where: { token, identifier: email },
                data: { identifier: `${USED_IDENTIFIER_PREFIX}${email}` },
            });
            if (claimed.count > 0) {
                const proven = await tx.user.updateMany({
                    where: {
                        id: user.id,
                        email: user.email,
                        emailVerified: null,
                    },
                    data: {
                        emailVerified: new Date(),
                        sessionVersion: { increment: 1 },
                    },
                });
                if (proven.count > 0) await revokeUnprovenAccess(user.id, tx);
                return { success: "Email verified successfully!" };
            }
            // Used, or replaced by a newer link, since it was read.
            record = await find();
        }

        if (record?.identifier.startsWith(USED_IDENTIFIER_PREFIX)) {
            const user = await findUserByEmail(
                record.identifier.slice(USED_IDENTIFIER_PREFIX.length),
                tx,
            );
            if (user?.emailVerified) {
                return { success: "Your email address is already verified." };
            }
        }
        return { error: "Invalid token!" };
    });
}
