"use server";

import { Prisma, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { devOnlyLink } from "@/features/auth/lib/dev-link";
import { sendVerificationEmail } from "@/features/auth/lib/email";
import { isEmailTaken } from "@/features/auth/lib/find-user";
import { generateVerificationToken } from "@/features/auth/lib/tokens";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { withReturnPath } from "@/lib/return-path";
import { getAppUrl } from "@/lib/url";
import { registerSchema } from "@/schemas/auth";

/** Which input a failure is about; null is the request as a whole. */
export type RegisterField = "name" | "email" | "password" | null;

export type RegisterResult =
    | { success: true; message: string; verifyUrl?: string }
    | {
          success: false;
          error: string;
          field: RegisterField;
          /** What was typed, so the form can keep it. Never the password. */
          values: { name: string; email: string };
      };

const EMAIL_TAKEN = "Email already in use";

function toRegisterField(path: PropertyKey | undefined): RegisterField {
    return path === "name" || path === "email" || path === "password"
        ? path
        : null;
}

export async function registerAction(
    state: unknown,
    formData: FormData,
): Promise<RegisterResult> {
    const typed = (key: string) => {
        const value = formData.get(key);
        return typeof value === "string" ? value : "";
    };
    const fail = (
        error: string,
        field: RegisterField = null,
    ): RegisterResult => ({
        success: false,
        error,
        field,
        values: { name: typed("name"), email: typed("email") },
    });

    try {
        const data = Object.fromEntries(formData.entries());
        const validated = registerSchema.safeParse(data);
        if (!validated.success) {
            const issue = validated.error.issues[0];
            return fail(
                issue?.message ?? "Invalid input",
                toRegisterField(issue?.path[0]),
            );
        }

        const { name, email, password } = validated.data;

        if (await isEmailTaken(email)) {
            return fail(EMAIL_TAKEN, "email");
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
            return fail(
                "Your account was created, but we could not send the confirmation email. Log in to resend it.",
            );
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
            return fail("Failed to automatically sign in after registration");
        }

        // Someone registered the same address between the check and the write.
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
        ) {
            return fail(EMAIL_TAKEN, "email");
        }

        reportError("Register error:", error);
        return fail("An unexpected error occurred");
    }
}
