"use server";

import bcrypt from "bcryptjs";

import { auth, updateSession } from "@/features/auth/lib/auth";
import { deletePasswordResetTokens } from "@/features/auth/lib/password-reset-tokens";
import { withRenewedSession } from "@/features/auth/lib/session-check";
import { updatePasswordSchema } from "@/features/profile/schemas";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

export type UpdatePasswordResult =
    | {
          success: true;
          data: { message: string };
          error?: never;
          code?: never;
      }
    | {
          success: false;
          error: string;
          code: string;
          data?: never;
      };

class PasswordReplacedError extends Error {}

/**
 * Sets the new hash, but only over the password that was just checked:
 * otherwise a change that started first could overwrite a reset. Returns the
 * raised session version, which ends every session of the account.
 *
 * Unused reset links go first, the order in which redeeming one takes its
 * locks, so the two cannot deadlock. The error brings them back.
 */
async function replacePassword(
    userId: string,
    checked: { email: string | null; password: string | null },
    passwordHash: string,
): Promise<number> {
    return db.$transaction(async (tx) => {
        if (checked.email) await deletePasswordResetTokens(checked.email, tx);

        const [changed] = await tx.user.updateManyAndReturn({
            where: { id: userId, password: checked.password },
            data: {
                password: passwordHash,
                sessionVersion: { increment: 1 },
            },
            select: { sessionVersion: true },
        });
        if (!changed) throw new PasswordReplacedError();
        return changed.sessionVersion;
    });
}

export async function updatePassword(
    prevState: unknown,
    formData: FormData,
): Promise<UpdatePasswordResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized", code: "UNAUTHORIZED" };
    }

    const data = Object.fromEntries(formData.entries());
    const parsed = updatePasswordSchema.safeParse(data);
    if (!parsed.success) {
        return {
            success: false,
            error: parsed.error.issues[0].message,
            code: "VALIDATION_ERROR",
        };
    }

    const { currentPassword, newPassword } = parsed.data;

    try {
        const user = await db.user.findUnique({
            where: { id: session.user.id },
            select: { email: true, password: true },
        });

        if (!user || !user.password) {
            return {
                success: false,
                error: "Password not set for this account (maybe you signed in with Google/GitHub?)",
                code: "NO_PASSWORD",
            };
        }

        const isValid = await bcrypt.compare(currentPassword, user.password);
        if (!isValid) {
            return {
                success: false,
                error: "Incorrect current password",
                code: "INVALID_PASSWORD",
            };
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        const sessionVersion = await replacePassword(
            session.user.id,
            user,
            hashedPassword,
        );

        // Every session but this browser's, which moves to the new version.
        try {
            await withRenewedSession(
                {
                    userId: session.user.id,
                    sessionVersion,
                },
                () => updateSession({}),
            );
        } catch (error) {
            // The password did change; this browser has to log in again.
            reportError("Renew session after password change error:", error);
        }

        return {
            success: true,
            data: {
                message:
                    "Password updated. Other devices are signed out within about a minute.",
            },
        };
    } catch (error) {
        if (error instanceof PasswordReplacedError) {
            return {
                success: false,
                error: "Your password was changed somewhere else just now. Reload the page and try again.",
                code: "CONFLICT",
            };
        }
        reportError("Update password error:", error);
        return {
            success: false,
            error: "Failed to update password",
            code: "INTERNAL_ERROR",
        };
    }
}
