import type { Metadata } from "next";
import { z } from "zod";

import { AuthSplitScreen } from "@/features/auth/components/auth-split-screen";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";
import { getPasswordResetTokenStatus } from "@/features/auth/lib/password-reset-tokens";

export const metadata: Metadata = {
    title: "Choose a new password",
    // The token is in the address, and a Referer must not repeat it, not even
    // to our own server and its logs, as "same-origin" would. The header in
    // next.config.ts says the same, for what is requested before this is read.
    referrer: "strict-origin",
};

const searchParamsSchema = z.object({
    token: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional()
        .catch(undefined),
});

const UNUSABLE_LINK = {
    invalid: "This reset link is invalid or has already been used.",
    expired: "This reset link has expired. Reset links last 1 hour.",
} as const;

export default async function ResetPasswordPage({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { token } = searchParamsSchema.parse(await searchParams);
    const status = token ? await getPasswordResetTokenStatus(token) : "invalid";

    return (
        <AuthSplitScreen>
            {/* Always the form: a reset that signs this browser out renders the
                page again, and the spent link must not replace its result. */}
            <ResetPasswordForm
                token={token ?? ""}
                linkError={
                    status === "valid" ? undefined : UNUSABLE_LINK[status]
                }
            />
        </AuthSplitScreen>
    );
}
