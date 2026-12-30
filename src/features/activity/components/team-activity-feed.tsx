"use client";

import Link from "next/link";

import { DisplayHeading } from "@/components/paddock/display-heading";
import { PaddockAvatar } from "@/components/paddock/paddock-avatar";
import { paddockPresenceVar } from "@/components/paddock/paddock-presence";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/format-time";

import {
    type ActivityStreamStatus,
    useActivityStream,
} from "../hooks/use-activity-stream";
import { describeActivity } from "../lib/describe-activity";
import { ACTIVITY_KIND_ICONS, type ActivityPayload } from "../types";

export interface TeamActivityFeedProps {
    workspaceId: string;
    initialEvents: ActivityPayload[];
    /** When the server started reading `initialEvents`. */
    asOf: string;
}

/** The connection state is a word as well as a dot, so it is never colour alone. */
const STATUS_DOT: Record<ActivityStreamStatus, string> = {
    live: "bg-paddock-ink shadow-[0_0_0_3px_var(--color-paddock-lime)]",
    connecting: "border-[1.5px] border-paddock-ink",
    offline: "bg-paddock-danger",
};

const FRAME =
    "min-w-0 overflow-hidden rounded-paddock-panel border border-paddock-rule bg-paddock-sheet";

function ActivityRow({ event }: { event: ActivityPayload }) {
    const { before, subject, after } = describeActivity(event);
    const actorName = event.actor?.name || "Someone";

    const content = (
        <>
            <span
                aria-hidden="true"
                className={cn(
                    "absolute inset-y-0 left-0 w-1",
                    !event.actor && "bg-paddock-rule",
                )}
                style={
                    event.actor
                        ? {
                              backgroundColor: paddockPresenceVar(
                                  event.actor.id,
                              ),
                          }
                        : undefined
                }
            />
            {event.actor ? (
                <PaddockAvatar
                    person={{
                        id: event.actor.id,
                        name: actorName,
                        image: event.actor.image,
                    }}
                    size="lg"
                    decorative
                />
            ) : (
                <span
                    aria-hidden="true"
                    className="paddock-night flex size-10 shrink-0 items-center justify-center rounded-[10px] text-paddock-lime"
                >
                    {ACTIVITY_KIND_ICONS[event.kind]}
                </span>
            )}
            <span className="min-w-0 flex-1 text-[0.9375rem] leading-snug">
                <span className="font-bold">{actorName}</span> {before}
                {subject ? (
                    <>
                        {" "}
                        <strong className="break-words">“{subject}”</strong>
                    </>
                ) : null}
                {after ? ` ${after}` : null}
            </span>
            <time
                suppressHydrationWarning
                dateTime={event.createdAt}
                className="paddock-mono shrink-0 pt-0.5 text-xs text-paddock-subtle"
            >
                {formatRelativeTime(event.createdAt)}
            </time>
        </>
    );

    const classes =
        "relative flex w-full items-start gap-3.5 bg-paddock-sheet py-4 pr-5.5 pl-6.5 text-left no-underline";

    return event.href ? (
        <Link
            href={event.href}
            className={cn(
                classes,
                "hover:bg-[color-mix(in_srgb,var(--color-paddock-ink)_6%,var(--color-paddock-sheet))]",
            )}
        >
            {content}
        </Link>
    ) : (
        <div className={classes}>{content}</div>
    );
}

/**
 * Everything anyone did in the workspace, newest first, live over SSE
 * (FR-13). The personal inbox (what was addressed to you) is the
 * notification feed beside it.
 */
export function TeamActivityFeed({
    workspaceId,
    initialEvents,
    asOf,
}: TeamActivityFeedProps) {
    const { events, status } = useActivityStream(
        workspaceId,
        initialEvents,
        asOf,
    );

    return (
        <section
            aria-labelledby="team-activity-heading"
            data-testid="team-activity"
            className={FRAME}
        >
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-paddock-rule px-5.5 py-4.5">
                <h2
                    id="team-activity-heading"
                    className="paddock-heavy m-0 text-[1.375rem]"
                >
                    Team activity
                </h2>
                <span className="paddock-mono flex items-center gap-1.5 text-xs text-paddock-subtle">
                    <span
                        aria-hidden="true"
                        className={cn(
                            "size-2 rounded-full",
                            STATUS_DOT[status],
                        )}
                    />
                    <span className="sr-only">Live updates: </span>
                    {status}
                </span>
            </header>

            {events.length === 0 ? (
                <div className="flex flex-col gap-3 px-6 py-10 sm:px-8">
                    <DisplayHeading
                        as="h3"
                        size="md"
                        serif="Nothing"
                        heavy="yet"
                    />
                    <p className="m-0 max-w-[52ch] text-paddock-subtle">
                        New documents, new and assigned tasks, finished tasks
                        and new members show up here as they happen.
                    </p>
                </div>
            ) : (
                <ul aria-live="polite" className="m-0 list-none p-0">
                    {events.map((event) => (
                        <li
                            key={event.id}
                            className="border-b border-paddock-rule last:border-b-0"
                        >
                            <ActivityRow event={event} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
