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

export const loginSchema = z.object({
    email: emailSchema,
    password: z.string().min(1, "Password is required"),
});

export const registerSchema = z.object({
    name: personNameSchema,
    email: emailSchema,
    password: z.string().min(8, "Password must be at least 8 characters"),
});

export const forgotPasswordSchema = z.object({
    email: emailSchema,
});

export const resetPasswordSchema = z
    .object({
        token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid reset link"),
        password: z.string().min(8, "Password must be at least 8 characters"),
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
