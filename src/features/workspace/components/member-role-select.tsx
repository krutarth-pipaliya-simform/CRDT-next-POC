"use client";

import { useState, useTransition } from "react";

import { PaddockSelect } from "@/components/paddock/paddock-field";
import { updateMemberRoleAction } from "@/features/workspace/actions/update-member-role";
import { reportCallFailure } from "@/lib/report-error";
import { WORKSPACE_ROLE_LABELS, type WorkspaceRole } from "@/schemas/workspace";

const ROLE_OPTIONS = (["ADMIN", "MEMBER", "GUEST"] as const).map((role) => ({
    value: role,
    label: WORKSPACE_ROLE_LABELS[role],
}));

export interface MemberRoleSelectProps {
    workspaceId: string;
    memberId: string;
    memberName: string;
    role: WorkspaceRole;
}

/**
 * An admin's control over another member's role. The change applies as soon
 * as it is picked; on failure the select returns to the saved role and says
 * why.
 */
export function MemberRoleSelect({
    workspaceId,
    memberId,
    memberName,
    role,
}: MemberRoleSelectProps) {
    const [value, setValue] = useState<WorkspaceRole>(role);
    const [error, setError] = useState<string | null>(null);
    const [isPending, startTransition] = useTransition();

    const handleChange = (next: WorkspaceRole) => {
        const previous = value;
        setValue(next);
        setError(null);
        startTransition(async () => {
            try {
                const result = await updateMemberRoleAction({
                    workspaceId,
                    memberId,
                    role: next,
                });
                if (!result.success) {
                    setValue(previous);
                    setError(result.error);
                }
            } catch (error) {
                reportCallFailure("[workspace] role call failed", error);
                setValue(previous);
                setError("Could not reach the server. Try again.");
            }
        });
    };

    return (
        <PaddockSelect
            id={`member-role-${memberId}`}
            label={`Role for ${memberName}`}
            hideLabel
            options={ROLE_OPTIONS}
            value={value}
            disabled={isPending}
            error={error ?? undefined}
            onChange={(event) =>
                handleChange(event.target.value as WorkspaceRole)
            }
            wrapperClassName="w-34"
            className="h-10 text-sm"
        />
    );
}
