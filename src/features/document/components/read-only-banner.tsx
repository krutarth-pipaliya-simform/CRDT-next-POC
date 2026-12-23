"use client";

import { Lock, ShieldAlert } from "lucide-react";

import { PaddockButton } from "@/components/paddock/paddock-button";

import type { ReadOnlyReason } from "../types";

export interface ReadOnlyBannerProps {
    reason: ReadOnlyReason;
    onTakeOverEditing: () => void;
}

const MESSAGES: Record<
    NonNullable<ReadOnlyReason>,
    { title: string; body: string }
> = {
    another_session: {
        title: "Read-only mode active — you have this open in another tab",
        body: "Edits from everyone still arrive live. Take over to write here instead.",
    },
    taken_over: {
        title: "Editing session taken over — another tab is editing now",
        body: "Another session for your account took over editing. Edits from everyone still arrive live.",
    },
    guest: {
        title: "View only — guests can read this document",
        body: "Edits from members still arrive live. Ask an admin for the Member role to write here.",
    },
    deleted: {
        title: "This document was deleted",
        body: "Nothing you write here can be saved any more. The text is still on this page; copy what you need before you leave.",
    },
    no_edit_access: {
        title: "You can no longer edit this document",
        body: "Your role changed or you were removed from the workspace. Your last edits may not be saved; copy them, then ask an admin for access and reload.",
    },
};

/**
 * A night band over the canvas: this session is spectating, and here is the
 * one action that changes that. It stays dark in both themes.
 */
export function ReadOnlyBanner({
    reason,
    onTakeOverEditing,
}: ReadOnlyBannerProps) {
    const { title, body } = MESSAGES[reason ?? "another_session"];
    // Another tab of yours holds the lock: the only case with a way back.
    const canTakeOver =
        reason === null ||
        reason === "another_session" ||
        reason === "taken_over";
    const isAlert = canTakeOver ? reason === "taken_over" : reason !== "guest";

    return (
        <div
            role="alert"
            aria-live="polite"
            data-testid="read-only-banner"
            className="paddock-night paddock-in flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5 rounded-paddock-card px-5 py-4"
        >
            <div className="flex min-w-0 items-center gap-3.5">
                <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-paddock bg-paddock-lime text-paddock-on-fill"
                >
                    {isAlert ? (
                        <ShieldAlert
                            className="size-[1.125rem]"
                            strokeWidth={2}
                        />
                    ) : (
                        <Lock className="size-[1.125rem]" strokeWidth={2} />
                    )}
                </span>

                <div className="min-w-0">
                    <p className="m-0 text-[0.9375rem] font-bold">{title}</p>
                    <p className="m-0 mt-0.5 text-[0.84375rem] text-paddock-night-subtle">
                        {body}
                    </p>
                </div>
            </div>

            {canTakeOver ? (
                <PaddockButton
                    surface="night"
                    size="sm"
                    onClick={onTakeOverEditing}
                    className="w-full sm:w-auto"
                >
                    Take over editing
                </PaddockButton>
            ) : null}
        </div>
    );
}
