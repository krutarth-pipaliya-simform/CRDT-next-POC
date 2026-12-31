"use client";

import { useEffect, useState } from "react";

import { liveStream } from "@/lib/live-stream";
import { settledBefore } from "@/lib/reconcile-snapshot";
import {
    activityCatchUpSchema,
    activityPayloadSchema,
} from "@/schemas/activity";

import { mergeActivity, reconcileActivity } from "../lib/serialize";
import { ACTIVITY_STREAM_LIMIT, type ActivityPayload } from "../types";

export type ActivityStreamStatus = "connecting" | "live" | "offline";

/**
 * Streams one workspace's activity over the page's live stream and merges it
 * with what the server rendered. Every connection opens with a `catch-up`
 * frame, so events recorded while the stream was down appear too, and those of
 * a task or document deleted since go; a refresh (new `initialEvents`, read at
 * `asOf`) does the same. Stops for good on `revoked` (the user lost access).
 */
export function useActivityStream(
    workspaceId: string,
    initialEvents: ActivityPayload[],
    asOf: string,
): { events: ActivityPayload[]; status: ActivityStreamStatus } {
    const [rendered, setRendered] = useState(initialEvents);
    const [events, setEvents] = useState(initialEvents);
    const [status, setStatus] = useState<ActivityStreamStatus>("connecting");

    if (rendered !== initialEvents) {
        setRendered(initialEvents);
        setEvents((prev) =>
            reconcileActivity(
                prev.filter((item) => item.workspaceId === workspaceId),
                initialEvents,
                settledBefore(asOf),
            ),
        );
    }

    useEffect(() => {
        let isRevoked = false;
        const own = (incoming: ActivityPayload[]) =>
            incoming.filter((item) => item.workspaceId === workspaceId);

        return liveStream.subscribe({
            feed: { kind: "activity", workspaceId },
            on: {
                activity: (data) => {
                    const incoming = own([activityPayloadSchema.parse(data)]);
                    setEvents((prev) =>
                        mergeActivity(prev, incoming, ACTIVITY_STREAM_LIMIT),
                    );
                },
                "catch-up": (data) => {
                    const latest = own(
                        activityCatchUpSchema.parse(data).events,
                    );
                    // No margin: the server reads this after it subscribed, so
                    // whatever commits later follows as an `activity` frame.
                    setEvents((prev) =>
                        reconcileActivity(prev, latest, Infinity),
                    );
                },
                revoked: () => {
                    isRevoked = true;
                    setStatus("offline");
                },
            },
            onStatus: (next) => {
                if (isRevoked) return;
                setStatus(next === "periodic" ? "live" : next);
            },
        });
    }, [workspaceId]);

    return { events, status };
}
