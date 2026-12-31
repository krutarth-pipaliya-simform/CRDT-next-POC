import { z } from "zod";

/** How an email address is stored and compared: trimmed, in lower case. */
export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

/** Every form that takes an email address uses this, so none can disagree. */
export const emailSchema = z
    .string()
    .transform(normalizeEmail)
    .pipe(z.string().email("Invalid email address"));

/**
 * A person's name, on registration and on the profile page. The limit also
 * protects others: every member's name is read again for each chat mention.
 */
export const personNameSchema = z
    .string({ error: "Enter your name" })
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(50, "Name must be at most 50 characters");

/** bcrypt reads only this many bytes and ignores the rest. */
const PASSWORD_MAX_BYTES = 72;

/**
 * A password being set. Signing in and "current password" must not use this:
 * a longer password from before the limit still has to work there.
 */
export const newPasswordSchema = z
    .string()
    .min(8, "Password must be at least 8 characters")
    .refine(
        (value) => new TextEncoder().encode(value).length <= PASSWORD_MAX_BYTES,
        "Password is too long. Use at most 72 characters, fewer with emoji or accented letters.",
    );

export const loginSchema = z.object({
    email: emailSchema,
    password: z.string().min(1, "Password is required"),
});

export const registerSchema = z.object({
    name: personNameSchema,
    email: emailSchema,
    password: newPasswordSchema,
});

export const forgotPasswordSchema = z.object({
    email: emailSchema,
});

export const verifyEmailSchema = z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid verification link"),
    password: z.string().min(1, "Password is required"),
});

export const resetPasswordSchema = z
    .object({
        token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid reset link"),
        password: newPasswordSchema,
        confirmPassword: z.string().min(1, "Please confirm your new password"),
    })
    .refine((data) => data.password === data.confirmPassword, {
        message: "Passwords do not match",
        path: ["confirmPassword"],
    });

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
