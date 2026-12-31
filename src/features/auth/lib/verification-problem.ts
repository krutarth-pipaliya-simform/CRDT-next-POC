import type { VerifyTokenResult } from "@/features/auth/lib/tokens";

export type VerificationProblem = Extract<
    VerifyTokenResult,
    { success: false }
>["reason"];

/** What the verification page and its form say. */
export const VERIFICATION_PROBLEMS: Record<VerificationProblem, string> = {
    invalid: "This verification link is invalid or has been replaced.",
    expired:
        "This verification link has expired. Log in to get a new one, or choose a new password by email, which verifies your address too.",
    passwordless:
        "This account has no password yet. Choose one by email, which verifies your address too.",
    "wrong-password": "That is not the password of this account.",
    changed: "The account changed in the meantime. Try again.",
};
