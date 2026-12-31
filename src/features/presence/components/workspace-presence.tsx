"use client";

import { useMemo } from "react";
import Link from "next/link";

import { PaddockAvatar } from "@/components/paddock/paddock-avatar";
import type { PaddockPerson } from "@/components/paddock/paddock-presence";
import type { CollabTicket } from "@/lib/collab-rooms";
import { cn } from "@/lib/cn";
import type { UserStatusValue } from "@/schemas/presence";

import { useWorkspacePresence } from "../hooks/use-workspace-presence";
import { describeRoster, presenceRoster } from "../lib/resolve-presence";
import { StatusBadge } from "./status-badge";

export interface WorkspacePresenceProps {
    workspaceId: string;
    currentUserId: string;
    status: UserStatusValue;
    statusAt: number;
    ticket: CollabTicket | null;
    /** Everyone with access to the workspace. */
    members: PaddockPerson[];
    /** Where the roster leads; null renders it without a link. */
    href: string | null;
    /** Rendered after the faces (the caller's role tag). */
    children?: React.ReactNode;
    /** Faces shown before the rest collapse into "+n". */
    max?: number;
}

/**
 * The workspace's people in the nav, online ones first with their status
 * (FR-12), live from the workspace presence room. Offline faces are dimmed.
 */
export function WorkspacePresence({
    workspaceId,
    currentUserId,
    status,
    statusAt,
    ticket,
    members,
    href,
    children,
    max = 6,
}: WorkspacePresenceProps) {
    const online = useWorkspacePresence({
        workspaceId,
        userId: currentUserId,
        status,
        statusAt,
        ticket,
    });
    const roster = useMemo(
        () => presenceRoster(members, online),
        [members, online],
    );
    const description = describeRoster(roster);
    const onlineCount = roster.filter((e) => e.status !== "OFFLINE").length;
    const shown = roster.slice(0, max);
    const hidden = roster.length - shown.length;

    const content = (
        <>
            <span
                role="img"
                aria-label={description}
                className="inline-flex pl-[7px]"
            >
                {shown.map((entry) => (
                    <span
                        key={entry.id}
                        data-presence-user={entry.id}
                        data-presence-status={entry.status}
                        className="relative -ml-[7px] inline-flex"
                    >
                        <PaddockAvatar
                            person={entry}
                            size="sm"
                            ring="paper"
                            decorative
                            className={cn(
                                entry.status === "OFFLINE" && "opacity-45",
                            )}
                        />
                        <StatusBadge status={entry.status} />
                    </span>
                ))}
                {hidden > 0 ? (
                    <span
                        aria-hidden="true"
                        className="-ml-[7px] inline-flex size-[1.625rem] shrink-0 items-center justify-center rounded-full border-2 border-paddock-paper bg-paddock-inverse text-[0.625rem] font-bold text-paddock-on-inverse"
                    >
                        +{hidden}
                    </span>
                ) : null}
            </span>
            <span
                aria-hidden="true"
                className="paddock-mono text-xs text-paddock-subtle"
            >
                {onlineCount} online
            </span>
            {children}
        </>
    );

    const classes = "flex items-center gap-2.5 py-2 no-underline";
    return (
        <div data-testid="workspace-presence" title={description}>
            {href ? (
                <Link href={href} className={classes}>
                    {content}
                </Link>
            ) : (
                <div className={classes}>{content}</div>
            )}
        </div>
    );
}
