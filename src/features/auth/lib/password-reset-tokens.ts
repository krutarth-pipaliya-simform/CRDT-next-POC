import crypto from "crypto";

import type { Prisma } from "@prisma/client";

import { findUserByEmail } from "@/features/auth/lib/find-user";
import { revokeUnprovenAccess } from "@/features/auth/lib/revoke-access";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

/**
 * Password reset tokens live in the Auth.js `VerificationToken` table beside
 * the email verification tokens, kept apart by two things: the identifier is
 * namespaced (`password-reset:<email>`), and the stored token is the SHA-256
 * of the one emailed. A verification token can therefore never be redeemed as
 * a reset token or the other way round, and a database read leaks no usable
 * reset link.
 */
const RESET_IDENTIFIER_PREFIX = "password-reset:";
const RESET_TTL_MS = 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

function hashToken(rawToken: string) {
    return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function resetIdentifier(email: string) {
    return `${RESET_IDENTIFIER_PREFIX}${email}`;
}

export type CreatePasswordResetTokenResult =
    { status: "created"; token: string } | { status: "cooldown" };

/**
 * Issues a fresh one-hour token for `email`, replacing any earlier one, unless
 * one was issued in the last minute.
 */
export async function createPasswordResetToken(
    email: string,
): Promise<CreatePasswordResetTokenResult> {
    const identifier = resetIdentifier(email);
    const existing = await db.verificationToken.findFirst({
        where: { identifier },
        orderBy: { expires: "desc" },
    });

    if (existing) {
        const issuedAt = existing.expires.getTime() - RESET_TTL_MS;
        if (Date.now() - issuedAt < RESEND_COOLDOWN_MS) {
            return { status: "cooldown" };
        }
    }

    const token = crypto.randomBytes(32).toString("hex");

    await db.$transaction([
        db.verificationToken.deleteMany({ where: { identifier } }),
        db.verificationToken.create({
            data: {
                identifier,
                token: hashToken(token),
                expires: new Date(Date.now() + RESET_TTL_MS),
            },
        }),
    ]);

    return { status: "created", token };
}

/**
 * Takes back a token whose email could not be sent. Its row is also what the
 * cooldown reads, so without this a retry is told a link was already sent.
 * Never throws: the caller is already handling the failed send.
 */
export async function discardPasswordResetToken(
    rawToken: string,
): Promise<void> {
    try {
        await db.verificationToken.deleteMany({
            where: { token: hashToken(rawToken) },
        });
    } catch (error) {
        reportError("Discard password reset token error:", error);
    }
}

/**
 * Makes every unused reset link of an account useless. `email` is the account's
 * own stored address, the one its tokens are issued for.
 */
export async function deletePasswordResetTokens(
    email: string,
    client: Pick<Prisma.TransactionClient, "verificationToken">,
): Promise<void> {
    await client.verificationToken.deleteMany({
        where: { identifier: resetIdentifier(email) },
    });
}

export type PasswordResetTokenStatus = "valid" | "expired" | "invalid";

/** Lets the reset page say "expired" before the user types a new password. */
export async function getPasswordResetTokenStatus(
    rawToken: string,
): Promise<PasswordResetTokenStatus> {
    const record = await db.verificationToken.findUnique({
        where: { token: hashToken(rawToken) },
    });

    if (!record || !record.identifier.startsWith(RESET_IDENTIFIER_PREFIX)) {
        return "invalid";
    }

    return record.expires < new Date() ? "expired" : "valid";
}

export type ConsumePasswordResetTokenResult =
    { success: true; userId: string } | { success: false; error: string };

/**
 * Redeems a token once and sets the password hash. The token is deleted with a
 * conditional `deleteMany` inside the transaction, so of two concurrent
 * redemptions only the one that deletes the row writes a password. Following
 * the link proves the inbox is the user's, so an unverified email becomes
 * verified, and every other outstanding reset token for the address dies too.
 * Raising the session version ends every session the account has. If this is what
 * proves the address, a stranger may have set the account up, so their linked
 * sign-ins go too; a verified account keeps its own.
 */
export async function consumePasswordResetToken(
    rawToken: string,
    passwordHash: string,
): Promise<ConsumePasswordResetTokenResult> {
    const hashed = hashToken(rawToken);

    return db.$transaction(
        async (tx): Promise<ConsumePasswordResetTokenResult> => {
            const record = await tx.verificationToken.findUnique({
                where: { token: hashed },
            });

            if (
                !record ||
                !record.identifier.startsWith(RESET_IDENTIFIER_PREFIX)
            ) {
                return {
                    success: false,
                    error: "This reset link is invalid or has already been used.",
                };
            }

            if (record.expires < new Date()) {
                await tx.verificationToken.deleteMany({
                    where: { token: hashed },
                });
                return {
                    success: false,
                    error: "This reset link has expired. Request a new one.",
                };
            }

            const claimed = await tx.verificationToken.deleteMany({
                where: { token: hashed },
            });
            if (claimed.count === 0) {
                return {
                    success: false,
                    error: "This reset link is invalid or has already been used.",
                };
            }

            const email = record.identifier.slice(
                RESET_IDENTIFIER_PREFIX.length,
            );
            const user = await findUserByEmail(email, tx);
            if (!user) {
                return {
                    success: false,
                    error: "This reset link is invalid or has already been used.",
                };
            }

            await tx.user.update({
                where: { id: user.id },
                data: {
                    password: passwordHash,
                    sessionVersion: { increment: 1 },
                    emailVerified: user.emailVerified ?? new Date(),
                },
            });

            if (!user.emailVerified) await revokeUnprovenAccess(user.id, tx);

            await tx.verificationToken.deleteMany({
                where: { identifier: record.identifier },
            });

            return { success: true, userId: user.id };
        },
    );
}
