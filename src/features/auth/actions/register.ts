"use server";

import { Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { devOnlyLink } from "@/features/auth/lib/dev-link";
import { sendVerificationEmail } from "@/features/auth/lib/email";
import { generateVerificationToken } from "@/features/auth/lib/tokens";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { withReturnPath } from "@/lib/return-path";
import { getAppUrl } from "@/lib/url";
import { registerSchema } from "@/schemas/auth";

export async function registerAction(state: unknown, formData: FormData) {
    try {
        const data = Object.fromEntries(formData.entries());
        const validated = registerSchema.safeParse(data);
        if (!validated.success) {
            return { error: "Invalid input" };
        }

        const { name, email, password } = validated.data;

        // Check if user already exists
        const existingUser = await db.user.findUnique({
            where: { email },
        });

        if (existingUser) {
            return { error: "Email already in use" };
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        await db.user.create({
            data: {
                name,
                email,
                password: hashedPassword,
                // TODO(Tech-Debt): Remove hardcoded role when 'role' is removed from the User schema.
                // Users should receive their roles via WorkspaceMember records upon joining a workspace.
                role: Role.MEMBER,
                // Email is not verified by default
            },
        });

        // Generate verification token and send email
        const verificationToken = await generateVerificationToken(email);
        const appUrl = await getAppUrl();
        const returnTo = formData.get("callbackUrl");
        const verifyUrl = withReturnPath(
            `${appUrl}/verify-email?token=${verificationToken.token}`,
            returnTo,
        );

        try {
            await sendVerificationEmail(
                verificationToken.identifier,
                verificationToken.token,
                appUrl,
                returnTo,
            );
        } catch (error) {
            // The account exists now; signing up again would say "Email
            // already in use", so point at the resend instead.
            reportError("Register: verification email error:", error);
            return {
                error: "Your account was created, but we could not send the confirmation email. Log in to resend it.",
            };
        }

        return {
            success: true,
            message: "Confirmation email sent! Please check your inbox.",
            verifyUrl: devOnlyLink(verifyUrl),
        };
    } catch (error) {
        if (isRedirectError(error)) {
            throw error;
        }

        if (error instanceof AuthError) {
            return {
                error: "Failed to automatically sign in after registration",
            };
        }

        reportError("Register error:", error);
        return { error: "An unexpected error occurred" };
    }
}
