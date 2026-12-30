"use server";

import { auth } from "@/features/auth/lib/auth";
import { devOnlyLink } from "@/features/auth/lib/dev-link";
import { sendPasswordResetEmail } from "@/features/auth/lib/email";
import {
    createPasswordResetToken,
    discardPasswordResetToken,
} from "@/features/auth/lib/password-reset-tokens";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { getAppUrl } from "@/lib/url";

export type SendSetPasswordLinkResult =
    | { success: true; message: string; resetUrl?: string }
    | { success: false; error: string };

/**
 * For an account created through Google or GitHub, which has no password to
 * change: email a reset link, which sets the first one. The address comes from
 * the session, never from the form, so it can only reach the signed-in user.
 */
export async function sendSetPasswordLinkAction(): Promise<SendSetPasswordLinkResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { success: false, error: "Unauthorized" };
    }

    try {
        const user = await db.user.findUnique({
            where: { id: session.user.id },
            select: { email: true, password: true },
        });
        if (!user?.email) {
            return {
                success: false,
                error: "This account has no email address to send a link to.",
            };
        }
        if (user.password) {
            return {
                success: false,
                error: "This account already has a password. Reload to change it.",
            };
        }

        const issued = await createPasswordResetToken(user.email);
        if (issued.status === "cooldown") {
            return {
                success: true,
                message:
                    "A link was sent a moment ago. Check your inbox, or try again in a few minutes.",
            };
        }

        const resetUrl = `${await getAppUrl()}/reset-password?token=${issued.token}`;
        try {
            await sendPasswordResetEmail(user.email, resetUrl);
        } catch (error) {
            await discardPasswordResetToken(issued.token);
            throw error;
        }

        return {
            success: true,
            message: `A link to set your password is on its way to ${user.email}. It expires in 1 hour.`,
            resetUrl: devOnlyLink(resetUrl),
        };
    } catch (error) {
        reportError("Send set-password link error:", error);
        return {
            success: false,
            error: "Could not send the link. Try again in a moment.",
        };
    }
}
