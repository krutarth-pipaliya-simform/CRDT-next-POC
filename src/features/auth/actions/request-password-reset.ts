"use server";

import { devOnlyLink } from "@/features/auth/lib/dev-link";
import { sendPasswordResetEmail } from "@/features/auth/lib/email";
import { findUserByEmail } from "@/features/auth/lib/find-user";
import {
    createPasswordResetToken,
    discardPasswordResetToken,
} from "@/features/auth/lib/password-reset-tokens";
import { reportError } from "@/lib/report-error";
import { getAppUrl } from "@/lib/url";
import { forgotPasswordSchema } from "@/schemas/auth";

export type RequestPasswordResetResult =
    | { success: true; message: string; resetUrl?: string }
    | { success: false; error: string };

/**
 * The answer is the same whether or not the address has an account, so the
 * form cannot be used to find out who is registered. Accounts created through
 * Google or GitHub have no password yet; a reset gives them one.
 */
const GENERIC_MESSAGE =
    "If an account exists for that email, a reset link is on its way. It expires in 1 hour.";

export async function requestPasswordResetAction(
    state: unknown,
    formData: FormData,
): Promise<RequestPasswordResetResult> {
    const parsed = forgotPasswordSchema.safeParse(
        Object.fromEntries(formData.entries()),
    );
    if (!parsed.success) {
        return {
            success: false,
            error: parsed.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const typedEmail = formData.get("email");

    try {
        const user = await findUserByEmail(
            typeof typedEmail === "string" ? typedEmail : parsed.data.email,
        );
        if (!user?.email) {
            return { success: true, message: GENERIC_MESSAGE };
        }

        const issued = await createPasswordResetToken(user.email);
        if (issued.status === "cooldown") {
            return { success: true, message: GENERIC_MESSAGE };
        }

        const appUrl = await getAppUrl();
        const resetUrl = `${appUrl}/reset-password?token=${issued.token}`;
        try {
            await sendPasswordResetEmail(user.email, resetUrl);
        } catch (error) {
            await discardPasswordResetToken(issued.token);
            throw error;
        }

        return {
            success: true,
            message: GENERIC_MESSAGE,
            resetUrl: devOnlyLink(resetUrl),
        };
    } catch (error) {
        // Same answer as an unknown address: an error here only happens for
        // a real account (the send failed), so anything else would tell a
        // stranger which addresses are registered.
        reportError("Request password reset error:", error);
        return { success: true, message: GENERIC_MESSAGE };
    }
}
