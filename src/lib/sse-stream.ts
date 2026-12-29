import { liveAccessTtlSeconds } from "@/lib/live-access";
import { reportError } from "@/lib/report-error";

/** Comment frame interval that keeps proxies from closing an idle stream. */
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;

/**
 * A host that stops a request at `maxDuration` (300 s on `/api/live`) cuts it
 * off without a `renew` frame, so a stream ends itself well before that.
 */
export const SSE_MAX_AGE_MS = 280_000;

export const SSE_HEADERS: Record<string, string> = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    // The connection ends with its stream. A stopping server cannot exit while
    // clients keep reconnecting over a connection it left open.
    Connection: "close",
    // Disable proxy buffering (nginx and friends) so events are not batched
    "X-Accel-Buffering": "no",
};

export function formatSseEvent(event: string, data: unknown): string {
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** What a stream's source writes through. */
export interface SseChannel {
    send: (event: string, data: unknown) => void;
    /** Ends the stream and runs the teardown once. */
    close: () => void;
}

/** One of several sources that share a stream and can end on their own. */
export interface SseFeed {
    stop: () => void;
    /** Checks again that the reader may have it; called on every heartbeat. */
    recheck: () => void;
}

interface OpenStreams {
    isStopping: boolean;
    /** The teardown of every open stream. */
    ends: Set<() => void>;
}

declare global {
    var sseOpenStreams: OpenStreams | undefined;
}

/**
 * The streams this process has open, which end when it is asked to stop. A
 * stopping server first waits for open requests, and a stream would keep it
 * waiting until its host kills it (`docker stop`: 10 s, on every deploy with a
 * page open). The client sees an error and connects again by itself.
 *
 * Kept on `globalThis`, so a module reloaded in development adds no second
 * listener. Set up by the first stream, not on import: the build's workers
 * import routes too, and must still stop on SIGTERM.
 */
function openStreams(): OpenStreams {
    if (globalThis.sseOpenStreams) return globalThis.sseOpenStreams;
    const streams: OpenStreams = { isStopping: false, ends: new Set() };
    globalThis.sseOpenStreams = streams;
    process.once("SIGTERM", () => {
        streams.isStopping = true;
        for (const end of [...streams.ends]) end();
    });
    return streams;
}

export interface SseStreamOptions {
    /** The request's abort signal: a client that leaves ends the stream. */
    signal: AbortSignal;
    /** Payload of the opening `ready` frame, so EventSource fires `open`. */
    ready: unknown;
    /** Subscribes the stream to its source; returns the unsubscribe. */
    subscribe: (channel: SseChannel) => () => void;
    /**
     * Sends what the client may have missed while it had no stream (before
     * its first connection, or between two). It runs once, after `subscribe`,
     * and live frames wait until it settles, so nothing falls between the
     * read and the subscription and a snapshot never overwrites a newer
     * frame. If it rejects, the stream closes: the client then reconnects
     * and asks again, instead of showing a stale list as live.
     */
    catchUp?: (channel: SseChannel) => Promise<void>;
    /** Runs after every heartbeat frame, e.g. to re-check access. */
    onHeartbeat?: (channel: SseChannel) => void;
    heartbeatMs?: number;
    /**
     * When the client must connect again, which checks its session again.
     * Defaults to the access limit or `SSE_MAX_AGE_MS`, whichever is shorter.
     */
    maxAgeMs?: number;
    /** `Session.checkedAt` of the reader's session; shortens the default. */
    sessionCheckedAt?: number;
}

/**
 * A long-lived Server-Sent Events response. Every way a stream can end (the
 * request aborts, the reader cancels, a write fails because the reader went
 * away, the source closes it, or the server stops) runs one teardown, which
 * clears the heartbeat and unsubscribes, so no subscription outlives its
 * client.
 *
 * A session is only checked when a request arrives, so a stream does not live
 * longer than `maxAgeMs`: it ends with a `renew` frame, on which the client
 * reconnects at once. Someone who signed out meanwhile is then refused.
 */
export function createSseResponse({
    signal,
    ready,
    subscribe,
    catchUp,
    onHeartbeat,
    heartbeatMs = SSE_HEARTBEAT_INTERVAL_MS,
    sessionCheckedAt,
    maxAgeMs = Math.min(
        liveAccessTtlSeconds(sessionCheckedAt) * 1000,
        SSE_MAX_AGE_MS,
    ),
}: SseStreamOptions): Response {
    const encoder = new TextEncoder();
    const streams = openStreams();
    let teardown = () => {};

    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            let closed = false;
            let heartbeat: ReturnType<typeof setInterval> | null = null;
            let expiry: ReturnType<typeof setTimeout> | null = null;
            let unsubscribe: (() => void) | null = null;

            const write = (chunk: string) => {
                if (closed) return;
                try {
                    controller.enqueue(encoder.encode(chunk));
                } catch {
                    // The reader went away without an abort.
                    teardown();
                }
            };

            const channel: SseChannel = {
                send: (event, data) => write(formatSseEvent(event, data)),
                close: () => teardown(),
            };

            teardown = () => {
                if (closed) return;
                closed = true;
                streams.ends.delete(teardown);
                if (heartbeat) clearInterval(heartbeat);
                if (expiry) clearTimeout(expiry);
                unsubscribe?.();
                signal.removeEventListener("abort", teardown);
                try {
                    controller.close();
                } catch {
                    // Already closed or cancelled by the runtime
                }
            };

            if (signal.aborted || streams.isStopping) {
                teardown();
                return;
            }
            signal.addEventListener("abort", teardown);
            streams.ends.add(teardown);

            // Live frames held back while `catchUp` runs; null once it is done.
            let held: string[] | null = catchUp ? [] : null;
            const liveChannel: SseChannel = {
                send: (event, data) => {
                    const frame = formatSseEvent(event, data);
                    if (held) held.push(frame);
                    else write(frame);
                },
                close: channel.close,
            };

            unsubscribe = subscribe(liveChannel);
            if (closed) {
                // `subscribe` closed the channel itself.
                unsubscribe();
                return;
            }

            heartbeat = setInterval(() => {
                write(`: heartbeat ${Date.now()}\n\n`);
                if (!closed) onHeartbeat?.(channel);
            }, heartbeatMs);
            expiry = setTimeout(() => {
                channel.send("renew", {});
                channel.close();
            }, maxAgeMs);

            channel.send("ready", ready);

            if (catchUp) {
                void catchUp(channel).then(
                    () => {
                        const frames = held ?? [];
                        held = null;
                        frames.forEach(write);
                    },
                    (error: unknown) => {
                        reportError("[SSE] Catch-up failed:", error);
                        channel.close();
                    },
                );
            }
        },
        cancel() {
            teardown();
        },
    });

    return new Response(stream, { headers: SSE_HEADERS });
}
