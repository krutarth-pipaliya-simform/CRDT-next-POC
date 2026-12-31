"use client";

import { useActionState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";

import { PaddockInput } from "@/components/paddock/paddock-field";
import {
    verifyEmailAction,
    type VerifyEmailResult,
} from "@/features/auth/actions/verify-email";
import { AuthNotice } from "@/features/auth/components/auth-notice";
import { AUTH_TEXT_LINK } from "@/features/auth/components/auth-styles";
import { AuthSubmitButton } from "@/features/auth/components/auth-submit-button";
import { EmailVerifiedCard } from "@/features/auth/components/email-verified-card";
import { VerifyEmailCard } from "@/features/auth/components/verify-email-card";
import { settleAction } from "@/features/pwa/lib/action-failure";

export interface VerifyEmailFormProps {
    token: string;
    /** The login page, with where the person was going. */
    loginHref: string;
}

export function VerifyEmailForm({ token, loginHref }: VerifyEmailFormProps) {
    const [state, formAction, isPending] = useActionState(
        (previous: VerifyEmailResult | null, formData: FormData) =>
            settleAction(verifyEmailAction(previous, formData), {
                name: "[auth] verify email",
                outcome: "your email address was not verified",
                check: "Try logging in first.",
            }),
        null,
    );

    if (state?.success) {
        return (
            <EmailVerifiedCard
                body="Your email address is verified. You can log in now."
                loginHref={loginHref}
            />
        );
    }

    return (
        <VerifyEmailCard
            tag="One more step"
            serif="Verify your"
            heavy="email"
            body="Enter the password you chose when you signed up."
            Icon={KeyRound}
        >
            <form
                action={formAction}
                className="mt-2 flex w-full max-w-[25rem] flex-col gap-4 text-left"
            >
                <input type="hidden" name="token" value={token} />
                <PaddockInput
                    id="password"
                    name="password"
                    type="password"
                    label="Password"
                    placeholder="••••••••"
                    autoComplete="current-password"
                    required
                />

                {/* Gone while it runs, so a repeat is announced again. */}
                {state?.success === false && !isPending && (
                    <AuthNotice tone="danger">{state.error}</AuthNotice>
                )}

                <AuthSubmitButton pendingText="Verifying…" className="w-full">
                    Verify email
                </AuthSubmitButton>
            </form>

            <p className="m-0 max-w-[25rem] text-sm text-paddock-subtle">
                Forgot it, or did someone else sign up with your address?{" "}
                <Link href="/forgot-password" className={AUTH_TEXT_LINK}>
                    Choose a new password
                </Link>
            </p>
        </VerifyEmailCard>
    );
}
