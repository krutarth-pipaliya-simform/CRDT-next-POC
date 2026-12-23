import { liveAccessTtlSeconds } from "@/lib/live-access";

/** Comment frame interval that keeps proxies from closing an idle stream. */
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;

export const SSE_HEADERS: Record<string, string> = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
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

export interface SseStreamOptions {
    /** The request's abort signal: a client that leaves ends the stream. */
    signal: AbortSignal;
    /** Payload of the opening `ready` frame, so EventSource fires `open`. */
    ready: unknown;
    /** Subscribes the stream to its source; returns the unsubscribe. */
    subscribe: (channel: SseChannel) => () => void;
    /** Runs after every heartbeat frame, e.g. to re-check access. */
    onHeartbeat?: (channel: SseChannel) => void;
    heartbeatMs?: number;
    /** When the client must connect again, which checks its session again. */
    maxAgeMs?: number;
}

/**
 * A long-lived Server-Sent Events response. Every way a stream can end (the
 * request aborts, the reader cancels, a write fails because the reader went
 * away, or the source closes it) runs one teardown, which clears the
 * heartbeat and unsubscribes, so no subscription outlives its client.
 *
 * A session is only checked when a request arrives, so a stream does not live
 * longer than `maxAgeMs`: it ends with a `renew` frame, on which the client
 * reconnects at once. Someone who signed out meanwhile is then refused.
 */
export function createSseResponse({
    signal,
    ready,
    subscribe,
    onHeartbeat,
    heartbeatMs = SSE_HEARTBEAT_INTERVAL_MS,
    maxAgeMs = liveAccessTtlSeconds() * 1000,
}: SseStreamOptions): Response {
    const encoder = new TextEncoder();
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

            if (signal.aborted) {
                teardown();
                return;
            }
            signal.addEventListener("abort", teardown);

            unsubscribe = subscribe(channel);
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
        },
        cancel() {
            teardown();
        },
    });

    return new Response(stream, { headers: SSE_HEADERS });
}
