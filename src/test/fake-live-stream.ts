import type { LiveEvent, LiveStatus, LiveSubscriber } from "@/lib/live-stream";

const subscribers = new Set<LiveSubscriber>();

/**
 * Stands in for `@/lib/live-stream` in tests of what subscribes to it:
 * `jest.mock("@/lib/live-stream", () => jest.requireActual("@/test/fake-live-stream"))`.
 */
export const liveStream = {
    subscribe(subscriber: LiveSubscriber): () => void {
        subscribers.add(subscriber);
        return () => subscribers.delete(subscriber);
    },
};

export const feeds = () => [...subscribers].map(({ feed }) => feed);

export function emit(event: LiveEvent, data: unknown): void {
    for (const { on } of [...subscribers]) {
        on[event]?.(JSON.parse(JSON.stringify(data)));
    }
}

/** A connection is about to be made. */
export function open(): void {
    for (const { onOpen } of [...subscribers]) onOpen?.();
}

export function setStatus(status: LiveStatus): void {
    for (const { onStatus } of [...subscribers]) onStatus?.(status);
}

/** The stream turned out to be someone else's than the page's. */
export function otherUser(): void {
    for (const { onOtherUser } of [...subscribers]) onOtherUser?.();
}

export const userIds = () => [...subscribers].map(({ userId }) => userId);
