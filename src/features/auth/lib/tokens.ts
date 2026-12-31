import crypto from "crypto";

import bcrypt from "bcryptjs";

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

/** What a verification link can still do. */
export type VerificationLinkStatus =
    /** Verifies the address once the account's password is given. */
    | "valid"
    /** The address is verified already, by this link or in another way. */
    | "verified"
    /** Nobody can give a password: the account never had one. */
    | "passwordless"
    | "expired"
    | "invalid";

type VerificationLink =
    | {
          status: "valid";
          identifier: string;
          user: { id: string; email: string | null };
          passwordHash: string;
      }
    | { status: Exclude<VerificationLinkStatus, "valid"> };

async function readLink(token: string): Promise<VerificationLink> {
    const record = await db.verificationToken.findUnique({ where: { token } });
    if (!record) return { status: "invalid" };

    const { identifier } = record;
    const used = identifier.startsWith(USED_IDENTIFIER_PREFIX);
    const user = await findUserByEmail(
        used ? identifier.slice(USED_IDENTIFIER_PREFIX.length) : identifier,
    );
    if (user?.emailVerified) return { status: "verified" };
    if (!user || used) return { status: "invalid" };

    const secret = await db.user.findUnique({
        where: { id: user.id },
        select: { password: true },
    });
    if (!secret?.password) return { status: "passwordless" };
    if (record.expires < new Date()) return { status: "expired" };
    return { status: "valid", identifier, user, passwordHash: secret.password };
}

/** `email` is the account's address, which whoever has the link knows. */
export type VerificationLinkView =
    | { status: "valid"; email: string }
    | { status: Exclude<VerificationLinkStatus, "valid"> };

/** For the page behind the link. Only reads: mail scanners open links too. */
export async function getVerificationLink(
    token: string,
): Promise<VerificationLinkView> {
    const link = await readLink(token);
    return link.status === "valid"
        ? { status: "valid", email: link.user.email ?? "" }
        : link;
}

export type VerifyTokenResult =
    | { success: true }
    | {
          success: false;
          reason:
              | Exclude<VerificationLinkStatus, "valid" | "verified">
              | "wrong-password"
              | "changed";
      };

/** Rolls the transaction back, so that the link stays usable. */
class AccountChangedError extends Error {}

/**
 * Uses a verification link, for someone who knows the account's password too.
 * The link proves the inbox and the password proves who registered. With the
 * link alone, a stranger who registered somebody else's address would get in
 * as soon as the owner, or a mail scanner, opened it.
 *
 * A used token stays behind under another identifier, so that opening the link
 * again can say that the address is verified. That is all it does: it never
 * writes, and the lookups for a resend do not see it.
 *
 * The token is claimed with a conditional update, before the user row (the
 * order in which a password reset takes its locks). The user row must still
 * have the password that was checked.
 *
 * Sessions, linked Google and GitHub sign-ins and notification subscriptions
 * from before are removed, because the address was not proven when they came.
 */
export async function verifyToken(
    token: string,
    password: string,
): Promise<VerifyTokenResult> {
    const link = await readLink(token);
    if (link.status === "verified") return { success: true };
    if (link.status !== "valid") {
        return { success: false, reason: link.status };
    }
    const { identifier, user, passwordHash } = link;

    // Outside the transaction: it is slow on purpose.
    if (!(await bcrypt.compare(password, passwordHash))) {
        return { success: false, reason: "wrong-password" };
    }

    try {
        await db.$transaction(async (tx) => {
            const claimed = await tx.verificationToken.updateMany({
                where: { token, identifier },
                data: { identifier: `${USED_IDENTIFIER_PREFIX}${identifier}` },
            });
            const proven =
                claimed.count > 0 &&
                (await tx.user.updateMany({
                    where: {
                        id: user.id,
                        email: user.email,
                        emailVerified: null,
                        password: passwordHash,
                    },
                    data: {
                        emailVerified: new Date(),
                        sessionVersion: { increment: 1 },
                    },
                }));
            if (!proven || proven.count === 0) throw new AccountChangedError();
            await revokeUnprovenAccess(user.id, tx);
        });
        return { success: true };
    } catch (error) {
        if (!(error instanceof AccountChangedError)) throw error;
    }

    // Another tab, a newer link, a password reset or a Google sign-in was
    // faster. Say how things stand now.
    const { status } = await readLink(token);
    if (status === "verified") return { success: true };
    return { success: false, reason: status === "valid" ? "changed" : status };
}
