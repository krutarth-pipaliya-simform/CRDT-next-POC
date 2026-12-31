"use client";

import { useState, useTransition } from "react";

import { ContourBackground } from "@/components/paddock/contour-background";
import { PaddockButton } from "@/components/paddock/paddock-button";
import { Tag } from "@/components/paddock/tag";
import { SAFE_TO_RETRY, settleAction } from "@/features/pwa/lib/action-failure";
import { createInvitationAction } from "@/features/workspace/actions/create-invitation";
import { cn } from "@/lib/cn";
import { INVITABLE_ROLES, WORKSPACE_ROLE_LABELS } from "@/schemas/workspace";

type InvitableRole = (typeof INVITABLE_ROLES)[number];

const ROLE_HINTS: Record<InvitableRole, string> = {
    MEMBER: "creates documents and tasks and joins the chat",
    GUEST: "reads documents, tasks and chat without changing them",
};

export interface InviteSectionProps {
    workspaceId: string;
    className?: string;
}

/**
 * Invite links, on a night panel. Night stays dark in both themes, which is
 * what lets the serif half of the heading be lime text.
 */
export function InviteSection({ workspaceId, className }: InviteSectionProps) {
    const [link, setLink] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [role, setRole] = useState<InvitableRole>("MEMBER");
    const [linkRole, setLinkRole] = useState<InvitableRole>("MEMBER");
    const [isPending, startTransition] = useTransition();

    const handleGenerate = () => {
        setError(null);
        setCopied(false);
        startTransition(async () => {
            const result = await settleAction(
                createInvitationAction(workspaceId, role),
                {
                    name: "[workspace] invite",
                    outcome: "no link was made",
                    check: SAFE_TO_RETRY,
                },
            );
            if (result.error) {
                setError(result.error);
            } else if ("data" in result && result.data) {
                setLinkRole(role);
                const origin =
                    typeof window !== "undefined" ? window.location.origin : "";
                setLink(`${origin}/invite/${result.data.token}`);
            }
        });
    };

    const handleCopy = async () => {
        if (!link) return;
        setError(null);
        try {
            await navigator.clipboard.writeText(link);
        } catch {
            // Refused by the browser, or a page without HTTPS, which has no
            // clipboard at all.
            setCopied(false);
            setError(
                "The link could not be copied. Select it below and copy it yourself.",
            );
            return;
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <section
            aria-labelledby="invite-heading"
            className={cn(
                "paddock-night relative overflow-hidden rounded-paddock-card px-7 pt-7.5 pb-7",
                className,
            )}
        >
            <ContourBackground pattern="panel" surface="night" />
            <div className="relative flex flex-col gap-4">
                <h2 id="invite-heading" className="m-0 leading-[0.86]">
                    <span className="paddock-serif block text-[clamp(2.25rem,5vw,2.875rem)] text-paddock-lime">
                        Invite
                    </span>{" "}
                    <span className="paddock-heavy block text-[clamp(1.875rem,4.2vw,2.375rem)]">
                        new members
                    </span>
                </h2>
                <p className="m-0 text-paddock-night-subtle">
                    Each link works once and expires after 24 hours. Whoever
                    opens it joins with the role you pick:{" "}
                    {WORKSPACE_ROLE_LABELS[role].toLowerCase()}{" "}
                    {ROLE_HINTS[role]}. Removing someone cancels every unused
                    link; lowering a role cancels those that grant more.
                </p>
                <fieldset className="m-0 flex flex-wrap items-center gap-2.5 border-0 p-0">
                    <legend className="sr-only">Invite as</legend>
                    {INVITABLE_ROLES.map((option) => (
                        <PaddockButton
                            key={option}
                            variant={role === option ? "primary" : "outline"}
                            voice="plain"
                            surface="night"
                            size="sm"
                            aria-pressed={role === option}
                            onClick={() => setRole(option)}
                            disabled={isPending}
                        >
                            {WORKSPACE_ROLE_LABELS[option]}
                        </PaddockButton>
                    ))}
                </fieldset>
                <PaddockButton
                    surface="night"
                    className="self-start"
                    onClick={handleGenerate}
                    pending={isPending}
                >
                    {isPending
                        ? "Generating..."
                        : link
                          ? "Generate another link"
                          : "Generate invite link"}
                </PaddockButton>

                {error ? (
                    <p
                        role="alert"
                        className="m-0 rounded-paddock bg-paddock-danger px-3.5 py-2.5 text-sm font-semibold text-paddock-on-danger"
                    >
                        {error}
                    </p>
                ) : null}

                {link ? (
                    <div className="paddock-in flex flex-col gap-2.5 rounded-[10px] bg-paddock-night-card p-4.5">
                        <label
                            htmlFor="shareable-link"
                            className="flex flex-col gap-2"
                        >
                            <Tag tone="night-subtle">Shareable link</Tag>
                            <input
                                id="shareable-link"
                                type="text"
                                readOnly
                                value={link}
                                onClick={(event) =>
                                    event.currentTarget.select()
                                }
                                className="paddock-mono h-11.5 w-full rounded-paddock border-[1.5px] border-paddock-float bg-paddock-night px-3.5 text-[0.8125rem] text-paddock-night-fg"
                            />
                        </label>
                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                surface="night"
                                size="sm"
                                onClick={() => void handleCopy()}
                                className={cn(
                                    copied &&
                                        "bg-paddock-night-fg text-paddock-night",
                                )}
                            >
                                {copied ? "Copied" : "Copy link"}
                            </PaddockButton>
                            <span className="paddock-mono text-xs text-paddock-night-subtle">
                                {WORKSPACE_ROLE_LABELS[linkRole]} · valid for 24
                                h
                            </span>
                            <span role="status" className="sr-only">
                                {copied ? "Link copied to the clipboard" : ""}
                            </span>
                        </div>
                    </div>
                ) : null}
            </div>
        </section>
    );
}
