"use client";

import { useActionState, useEffect, useId, useRef } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { paddockFieldClasses } from "@/components/paddock/paddock-styles";
import { DevVerifyQuickLink } from "@/features/auth/components/dev-verify-quick-link";
import {
    sendSetPasswordLinkAction,
    type SendSetPasswordLinkResult,
} from "@/features/profile/actions/send-set-password-link";
import {
    updatePassword,
    type UpdatePasswordResult,
} from "@/features/profile/actions/update-password";
import { settleAction } from "@/features/pwa/lib/action-failure";
import { cn } from "@/lib/cn";

import { ProfileNotice, ProfileSection } from "./profile-section";

interface NightPasswordFieldProps {
    id: string;
    name: string;
    label: string;
    autoComplete: string;
}

/**
 * A required password field for the night band. `PaddockInput` labels in ink,
 * which would vanish on night in the light theme, so the label here is set in
 * the night foreground; the field itself keeps the shared Paddock body.
 */
function NightPasswordField({
    id,
    name,
    label,
    autoComplete,
}: NightPasswordFieldProps) {
    return (
        <div className="flex flex-col gap-2">
            <label
                htmlFor={id}
                className="w-fit text-sm font-semibold text-paddock-night-fg"
            >
                {label}{" "}
                <span aria-hidden="true" className="text-paddock-lime">
                    *
                </span>
            </label>
            <input
                id={id}
                name={name}
                type="password"
                required
                autoComplete={autoComplete}
                className={cn(paddockFieldClasses, "h-13")}
            />
        </div>
    );
}

export interface PasswordFormProps {
    /**
     * False for accounts created through Google or GitHub: there is no current
     * password to confirm, so the section offers to email a link that sets one.
     * Defaults to true so existing callers keep the change form.
     */
    hasPassword?: boolean;
    /** Display names of the sign-in providers linked to the account. */
    providers?: string[];
}

export function PasswordForm({
    hasPassword = true,
    providers = [],
}: PasswordFormProps) {
    if (!hasPassword) {
        return <SetPasswordSection providers={providers} />;
    }
    return <ChangePasswordForm />;
}

function joinNames(names: string[]): string {
    if (names.length <= 1) {
        return names[0] ?? "";
    }
    return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

interface SetPasswordSectionProps {
    providers: string[];
}

function SetPasswordSection({ providers }: SetPasswordSectionProps) {
    const [state, action, isPending] =
        useActionState<SendSetPasswordLinkResult | null>(
            () =>
                settleAction(sendSetPasswordLinkAction(), {
                    name: "[profile] set password link",
                    outcome: "no email was sent",
                    check: "Check your inbox before trying again.",
                }),
            null,
        );
    // Gone while it runs, so the same message is announced again.
    const shown = isPending ? null : state;
    const via =
        providers.length > 0 ? joinNames(providers) : "a linked account";

    return (
        <ProfileSection
            tone="night"
            serif="Set a"
            heavy="password"
            description={`You sign in with ${via}, so this account has no password yet. Set one to also sign in with your email address.`}
        >
            <form
                action={action}
                className="flex flex-col gap-4"
                data-testid="set-password-section"
            >
                {shown?.success && (
                    <ProfileNotice intent="success">
                        {shown.message}
                    </ProfileNotice>
                )}
                {shown?.success && shown.resetUrl ? (
                    <DevVerifyQuickLink
                        verifyUrl={shown.resetUrl}
                        label="Set password now"
                    />
                ) : null}
                {shown?.success === false && (
                    <ProfileNotice intent="danger">{shown.error}</ProfileNotice>
                )}
                <div>
                    <PaddockButton
                        type="submit"
                        surface="night"
                        pending={isPending}
                    >
                        {isPending ? "Sending..." : "Email me a link"}
                    </PaddockButton>
                </div>
            </form>
        </ProfileSection>
    );
}

function ChangePasswordForm() {
    const [state, action, isPending] = useActionState(
        (previous: UpdatePasswordResult | null, formData: FormData) =>
            settleAction(updatePassword(previous, formData), {
                name: "[profile] change password",
                outcome: "your password was not changed",
                check: "If your old password no longer works, use the new one.",
                extra: { code: "CALL_FAILED" },
            }),
        null,
    );
    // Gone while it runs, so the same message is announced again.
    const shown = isPending ? null : state;
    const formRef = useRef<HTMLFormElement>(null);
    const idBase = useId();

    useEffect(() => {
        if (state?.success && formRef.current) {
            formRef.current.reset();
        }
    }, [state]);

    return (
        <ProfileSection
            tone="night"
            serif="Change"
            heavy="password"
            description="Update your password to keep your account secure."
        >
            <form action={action} ref={formRef} className="flex flex-col gap-4">
                {shown?.success && (
                    <ProfileNotice intent="success">
                        {shown.data?.message}
                    </ProfileNotice>
                )}
                {!shown?.success && shown?.error && (
                    <ProfileNotice intent="danger">{shown.error}</ProfileNotice>
                )}

                <NightPasswordField
                    id={`${idBase}-current`}
                    name="currentPassword"
                    label="Current Password"
                    autoComplete="current-password"
                />
                <NightPasswordField
                    id={`${idBase}-new`}
                    name="newPassword"
                    label="New Password"
                    autoComplete="new-password"
                />
                <NightPasswordField
                    id={`${idBase}-confirm`}
                    name="confirmPassword"
                    label="Confirm New Password"
                    autoComplete="new-password"
                />

                <div>
                    <PaddockButton
                        type="submit"
                        surface="night"
                        pending={isPending}
                    >
                        {isPending ? "Updating..." : "Update Password"}
                    </PaddockButton>
                </div>
            </form>
        </ProfileSection>
    );
}
