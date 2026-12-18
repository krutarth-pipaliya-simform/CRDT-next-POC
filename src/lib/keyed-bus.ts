import "server-only";

export type KeyedListener<T> = (payload: T) => void;

/**
 * Process-local publish/subscribe hub, keyed (a user id, a workspace id).
 * Backs the SSE streams: rows are written to PostgreSQL first, and this only
 * fans the fresh ones out to readers connected to *this* Node process. It is
 * deliberately in-memory (no Redis) for the POC; see the README's note on
 * horizontal scaling.
 */
export class KeyedBus<T> {
    private readonly listeners = new Map<string, Set<KeyedListener<T>>>();

    /** @param label Prefixes the log line when a listener throws. */
    constructor(private readonly label: string) {}

    subscribe(key: string, listener: KeyedListener<T>): () => void {
        const existing = this.listeners.get(key);

        if (existing) {
            existing.add(listener);
        } else {
            this.listeners.set(key, new Set([listener]));
        }

        return () => this.unsubscribe(key, listener);
    }

    private unsubscribe(key: string, listener: KeyedListener<T>): void {
        const subscribers = this.listeners.get(key);
        if (!subscribers) return;

        subscribers.delete(listener);
        if (subscribers.size === 0) {
            this.listeners.delete(key);
        }
    }

    publish(key: string, payload: T): void {
        const subscribers = this.listeners.get(key);
        if (!subscribers) return;

        subscribers.forEach((listener) => {
            try {
                listener(payload);
            } catch (error) {
                console.error(
                    `[${this.label}] Listener threw while dispatching:`,
                    error,
                );
            }
        });
    }

    subscriberCount(key: string): number {
        return this.listeners.get(key)?.size ?? 0;
    }
}
