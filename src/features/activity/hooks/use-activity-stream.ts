"use client";

import { useEffect, useMemo, useState } from "react";

import {
    activityCatchUpSchema,
    activityPayloadSchema,
} from "@/schemas/activity";

import { mergeActivity } from "../lib/serialize";
import { ACTIVITY_STREAM_LIMIT, type ActivityPayload } from "../types";

export type ActivityStreamStatus = "connecting" | "live" | "offline";

const RECONNECT_DELAY_MS = 5_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

/**
 * Streams one workspace's activity over SSE and merges it with what the
 * server rendered. Every connection opens with a `catch-up` frame, so events
 * recorded while the stream was down appear too. Reconnects with backoff after an error; stops for good on
 * `revoked` (the user lost access).
 */
export function useActivityStream(
    workspaceId: string,
    initialEvents: ActivityPayload[],
): { events: ActivityPayload[]; status: ActivityStreamStatus } {
    const [streamed, setStreamed] = useState<ActivityPayload[]>([]);
    const [status, setStatus] = useState<ActivityStreamStatus>("connecting");

    useEffect(() => {
        if (typeof EventSource === "undefined") return;

        let source: EventSource | null = null;
        let disposed = false;
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
        let reconnectDelay = RECONNECT_DELAY_MS;

        const handleActivity = (event: MessageEvent<string>) => {
            let payload: ActivityPayload;
            try {
                payload = activityPayloadSchema.parse(JSON.parse(event.data));
            } catch (error) {
                console.error(
                    "[Activity] Received an unparsable SSE frame:",
                    error,
                );
                return;
            }
            if (payload.workspaceId !== workspaceId) return;
            setStreamed((prev) =>
                mergeActivity(prev, [payload], ACTIVITY_STREAM_LIMIT),
            );
        };

        const handleCatchUp = (event: MessageEvent<string>) => {
            try {
                const { events } = activityCatchUpSchema.parse(
                    JSON.parse(event.data),
                );
                setStreamed((prev) =>
                    mergeActivity(
                        prev,
                        events.filter(
                            (item) => item.workspaceId === workspaceId,
                        ),
                        ACTIVITY_STREAM_LIMIT,
                    ),
                );
            } catch (error) {
                console.error(
                    "[Activity] Received an unparsable catch-up frame:",
                    error,
                );
            }
        };

        const connect = () => {
            if (disposed) return;
            setStatus("connecting");

            source = new EventSource(
                `/api/workspaces/${encodeURIComponent(workspaceId)}/activity/stream`,
            );
            const markLive = () => {
                reconnectDelay = RECONNECT_DELAY_MS;
                setStatus("live");
            };
            source.addEventListener("ready", markLive);
            source.addEventListener("activity", handleActivity);
            source.addEventListener("catch-up", handleCatchUp);
            // The server ends every stream after a while to check access again
            source.addEventListener("renew", () => {
                source?.close();
                connect();
            });
            source.addEventListener("revoked", () => {
                disposed = true;
                source?.close();
                setStatus("offline");
            });
            source.onopen = markLive;
            source.onerror = () => {
                source?.close();
                source = null;
                setStatus("offline");
                if (disposed) return;
                reconnectTimer = setTimeout(connect, reconnectDelay);
                reconnectDelay = Math.min(
                    reconnectDelay * 2,
                    MAX_RECONNECT_DELAY_MS,
                );
            };
        };

        connect();

        return () => {
            disposed = true;
            if (reconnectTimer) clearTimeout(reconnectTimer);
            source?.close();
        };
    }, [workspaceId]);

    const events = useMemo(
        () => mergeActivity(initialEvents, streamed, ACTIVITY_STREAM_LIMIT),
        [initialEvents, streamed],
    );

    return { events, status };
}
