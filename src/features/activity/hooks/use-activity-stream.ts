"use client";

import { useEffect, useMemo, useState } from "react";

import { liveStream } from "@/lib/live-stream";
import {
    activityCatchUpSchema,
    activityPayloadSchema,
} from "@/schemas/activity";

import { mergeActivity } from "../lib/serialize";
import { ACTIVITY_STREAM_LIMIT, type ActivityPayload } from "../types";

export type ActivityStreamStatus = "connecting" | "live" | "offline";

/**
 * Streams one workspace's activity over the page's live stream and merges it
 * with what the server rendered. Every connection opens with a `catch-up`
 * frame, so events recorded while the stream was down appear too. Stops for
 * good on `revoked` (the user lost access).
 */
export function useActivityStream(
    workspaceId: string,
    initialEvents: ActivityPayload[],
): { events: ActivityPayload[]; status: ActivityStreamStatus } {
    const [streamed, setStreamed] = useState<ActivityPayload[]>([]);
    const [status, setStatus] = useState<ActivityStreamStatus>("connecting");

    useEffect(() => {
        let isRevoked = false;
        const add = (incoming: ActivityPayload[]) =>
            setStreamed((prev) =>
                mergeActivity(
                    prev,
                    incoming.filter((item) => item.workspaceId === workspaceId),
                    ACTIVITY_STREAM_LIMIT,
                ),
            );

        return liveStream.subscribe({
            feed: { kind: "activity", workspaceId },
            on: {
                activity: (data) => add([activityPayloadSchema.parse(data)]),
                "catch-up": (data) =>
                    add(activityCatchUpSchema.parse(data).events),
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

    const events = useMemo(
        () => mergeActivity(initialEvents, streamed, ACTIVITY_STREAM_LIMIT),
        [initialEvents, streamed],
    );

    return { events, status };
}
