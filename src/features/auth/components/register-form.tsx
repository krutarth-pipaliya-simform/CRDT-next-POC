"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { PaddockInput } from "@/components/paddock/paddock-field";
import {
    registerAction,
    type RegisterField,
    type RegisterResult,
} from "@/features/auth/actions/register";
import { AuthHeading } from "@/features/auth/components/auth-heading";
import { AuthNotice } from "@/features/auth/components/auth-notice";
import { AUTH_TEXT_LINK } from "@/features/auth/components/auth-styles";
import { AuthSubmitButton } from "@/features/auth/components/auth-submit-button";
import { DevVerifyQuickLink } from "@/features/auth/components/dev-verify-quick-link";
import { SocialAuthButtons } from "@/features/auth/components/social-auth-buttons";
import { settleAction } from "@/features/pwa/lib/action-failure";
import { safeReturnPath, withReturnPath } from "@/lib/return-path";
import { textField } from "@/lib/text-field";

export function RegisterForm() {
    const [state, formAction, isPending] = useActionState(
        (previous: RegisterResult | null, formData: FormData) =>
            settleAction(registerAction(previous, formData), {
                name: "[auth] register",
                outcome: "the account was not created",
                check: "Try logging in before you register again.",
                extra: {
                    field: null,
                    values: {
                        name: textField(formData, "name"),
                        email: textField(formData, "email"),
                    },
                },
            }),
        null,
    );
    const failure = state?.success === false ? state : null;
    // Gone while registering, so the same message is announced again.
    const shown = isPending ? null : failure;
    const errorFor = (field: RegisterField) =>
        shown?.field === field ? shown.error : undefined;
    const returnTo = safeReturnPath(useSearchParams().get("callbackUrl"));
    const loginHref = withReturnPath("/login", returnTo);

    return (
        <div className="flex flex-col">
            <AuthHeading
                serif="Create your"
                heavy="account"
                className="mb-3.5"
            />
            <p className="m-0 mb-7.5 text-paddock-subtle">
                Then invite the people you write with.
            </p>

            {state?.success ? (
                <div className="flex flex-col gap-4">
                    <AuthNotice tone="success">{state.message}</AuthNotice>
                    {state.verifyUrl && (
                        <DevVerifyQuickLink verifyUrl={state.verifyUrl} />
                    )}
                    <p className="m-0 text-sm">
                        <Link href={loginHref} className={AUTH_TEXT_LINK}>
                            Back to log in
                        </Link>
                    </p>
                </div>
            ) : (
                <>
                    {/* React resets the form after the action, so what was
                        typed comes back as each field's default. */}
                    <form action={formAction} className="flex flex-col gap-4">
                        <input
                            type="hidden"
                            name="callbackUrl"
                            value={returnTo ?? ""}
                        />
                        <PaddockInput
                            id="name"
                            name="name"
                            type="text"
                            label="Name"
                            placeholder="Jane Doe"
                            autoComplete="name"
                            defaultValue={failure?.values.name}
                            error={errorFor("name")}
                            required
                        />
                        <PaddockInput
                            id="email"
                            name="email"
                            type="email"
                            label="Email"
                            placeholder="name@example.com"
                            autoComplete="email"
                            defaultValue={failure?.values.email}
                            error={errorFor("email")}
                            required
                        />
                        <PaddockInput
                            id="password"
                            name="password"
                            type="password"
                            label="Password"
                            placeholder="••••••••"
                            hint="At least 8 characters."
                            autoComplete="new-password"
                            error={errorFor("password")}
                            required
                            minLength={8}
                        />

                        {shown?.field === null && (
                            <AuthNotice tone="danger">{shown.error}</AuthNotice>
                        )}

                        <AuthSubmitButton className="mt-1.5 w-full">
                            Create account
                        </AuthSubmitButton>
                    </form>

                    <SocialAuthButtons callbackUrl={returnTo ?? "/"} />

                    <p className="mt-7 mb-0 text-sm">
                        Already have an account?{" "}
                        <Link href={loginHref} className={AUTH_TEXT_LINK}>
                            Log in
                        </Link>
                    </p>
                </>
            )}
        </div>
    );
}
