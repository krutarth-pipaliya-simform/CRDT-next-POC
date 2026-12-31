"use server";

import { verifyToken } from "@/features/auth/lib/tokens";
import { VERIFICATION_PROBLEMS } from "@/features/auth/lib/verification-problem";
import { reportError } from "@/lib/report-error";
import { verifyEmailSchema } from "@/schemas/auth";

export type VerifyEmailResult =
    { success: true } | { success: false; error: string };

export async function verifyEmailAction(
    state: unknown,
    formData: FormData,
): Promise<VerifyEmailResult> {
    const parsed = verifyEmailSchema.safeParse(
        Object.fromEntries(formData.entries()),
    );
    if (!parsed.success) {
        return {
            success: false,
            error: parsed.error.issues[0]?.message ?? "Invalid input",
        };
    }

    try {
        const result = await verifyToken(
            parsed.data.token,
            parsed.data.password,
        );
        return result.success
            ? result
            : { success: false, error: VERIFICATION_PROBLEMS[result.reason] };
    } catch (error) {
        reportError("Verify email error:", error);
        return {
            success: false,
            error: "We could not verify your email address. Try again.",
        };
    }
}
