"use client";

import { useActionState, useId } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockInput } from "@/components/paddock/paddock-field";
import {
    updateProfile,
    type UpdateProfileResult,
} from "@/features/profile/actions/update-profile";
import { SAFE_TO_RETRY, settleAction } from "@/features/pwa/lib/action-failure";
import { textField } from "@/lib/text-field";

import { ProfileNotice, ProfileSection } from "./profile-section";

export interface ProfileFormProps {
    initialName?: string;
}

export function ProfileForm({ initialName }: ProfileFormProps) {
    const [state, action, isPending] = useActionState(
        (previous: UpdateProfileResult | null, formData: FormData) =>
            settleAction(updateProfile(previous, formData), {
                name: "[profile] name",
                hasText: true,
                outcome: "your name was not saved",
                check: SAFE_TO_RETRY,
                extra: {
                    code: "CALL_FAILED",
                    name: textField(formData, "name"),
                },
            }),
        null,
    );
    // Gone while saving, so the same message is announced again.
    const shown = isPending ? null : state;
    const nameId = useId();

    return (
        <ProfileSection
            serif="Profile"
            heavy="information"
            description="Update your personal details here."
        >
            <form action={action} className="flex flex-col gap-4">
                <PaddockInput
                    id={nameId}
                    name="name"
                    label="Full Name"
                    // Keeps what was typed when React resets the form after a
                    // failed save.
                    defaultValue={
                        state?.success === false ? state.name : initialName
                    }
                    placeholder="John Doe"
                    autoComplete="name"
                />

                {shown?.success && (
                    <ProfileNotice intent="success">
                        {shown.data?.message}
                    </ProfileNotice>
                )}
                {!shown?.success && shown?.error && (
                    <ProfileNotice intent="danger">{shown.error}</ProfileNotice>
                )}

                <div>
                    <PaddockButton type="submit" pending={isPending}>
                        {isPending ? "Saving..." : "Save name"}
                    </PaddockButton>
                </div>
            </form>
        </ProfileSection>
    );
}
