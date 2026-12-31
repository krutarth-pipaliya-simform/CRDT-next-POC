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
    /** The address being verified. */
    email: string;
    /** The login page, with where the person was going. */
    loginHref: string;
}

/** The form with the focus is gone; the result takes it and is read out. */
const takeFocus = (element: HTMLElement | null) => element?.focus();

export function VerifyEmailForm({
    token,
    email,
    loginHref,
}: VerifyEmailFormProps) {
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
            <div
                ref={takeFocus}
                tabIndex={-1}
                role="status"
                className="flex w-full justify-center outline-none"
            >
                <EmailVerifiedCard
                    body="Your email address is verified. You can log in now."
                    loginHref={loginHref}
                />
            </div>
        );
    }

    // Gone while it runs, so a repeat is announced again.
    const error = isPending ? undefined : state?.error;
    const onPassword =
        state !== null && "field" in state && state.field === "password";

    return (
        <VerifyEmailCard
            tag="One more step"
            serif="Verify your"
            heavy="email"
            body={`Enter the password you chose when you signed up as ${email}.`}
            Icon={KeyRound}
        >
            <form
                action={formAction}
                className="mt-2 flex w-full max-w-[25rem] flex-col gap-4 text-left"
            >
                <input type="hidden" name="token" value={token} />
                {/* Tells a password manager which account this is. */}
                <input
                    type="text"
                    autoComplete="username"
                    value={email}
                    readOnly
                    hidden
                />
                <PaddockInput
                    id="password"
                    name="password"
                    type="password"
                    label="Password"
                    placeholder="••••••••"
                    autoComplete="current-password"
                    required
                    error={onPassword ? error : undefined}
                />

                {error && !onPassword && (
                    <AuthNotice tone="danger">{error}</AuthNotice>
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
