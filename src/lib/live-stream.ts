import { takeLiveSlot } from "@/lib/live-slots";
import { reportError } from "@/lib/report-error";
import { readyFrameSchema, revokedFrameSchema } from "@/schemas/live";

/**
 * - `live`: the stream is open;
 * - `periodic`: every slot is taken by other windows, so this page asks for
 *   the current state every few seconds instead (`PEEK_INTERVAL_MS`, and up
 *   to `MAX_PEEK_INTERVAL_MS` while nothing changes).
 */
export type LiveStatus = "connecting" | "live" | "periodic" | "offline";

const LIVE_EVENTS = [
    "inbox",
    "notification",
    "role",
    "board",
    "tasks",
    "catch-up",
    "activity",
    "revoked",
] as const;
export type LiveEvent = (typeof LIVE_EVENTS)[number];

/** The frame each feed opens with, which holds its whole current state. */
const OPENING_FRAME = {
    inbox: "inbox",
    board: "board",
    activity: "catch-up",
} as const satisfies Record<string, LiveEvent>;

export interface LiveSubscriber {
    /** What this subscriber needs beside the inbox, which is always sent. */
    feed?: { kind: "board" | "activity"; workspaceId: string };
    /** Frames by name. A handler that throws makes the stream start over. */
    on: Partial<Record<LiveEvent, (data: unknown) => void>>;
    onStatus?: (status: LiveStatus) => void;
    /**
     * Runs just before each connection is made: the opening frames that follow
     * were read after this moment, and may lack anything saved later.
     */
    onOpen?: () => void;
    /** Who the page was opened as (see `usePageUser`). The bell says so. */
    userId?: string;
    /** Someone else is logged in on this browser now: the stream has ended. */
    onOtherUser?: () => void;
}

/** A frame's data without when it was read, which differs every time. */
function withoutReadTime(data: string): string {
    return JSON.stringify(JSON.parse(data), (key, value: unknown) =>
        key === "asOf" ? undefined : value,
    );
}

/** How long a hidden page keeps its stream. */
export const HIDDEN_GRACE_MS = 5_000;
export const PEEK_INTERVAL_MS = 5_000;
/**
 * While nothing changes. Without a slot, an update takes this long at most,
 * plus the request: about ten seconds on a slow server.
 */
export const MAX_PEEK_INTERVAL_MS = 8_000;
const RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

/**
 * The page's one connection for live updates (`/api/live`), shared by the
 * header bell and by the board or the activity feed.
 *
 * Browsers share six HTTP/1.1 connections per site between all tabs, so a page
 * holds one only while it can be seen: a hidden page lets go after
 * `HIDDEN_GRACE_MS`, and one opened in the background does not start. Every
 * connection opens with the current state, so nothing is lost meanwhile.
 *
 * A connection carries whoever is logged in when it is made. Once that is not
 * the page's user, the stream ends until a reload and none of it is passed on.
 *
 * Use the `liveStream` below; the factory is for tests.
 */
export function createLiveStream() {
    const subscribers = new Set<LiveSubscriber>();
    /** Workspaces the server refused: not asked for again by these. */
    const revoked = new WeakSet<LiveSubscriber>();
    let source: EventSource | null = null;
    let sourceUrl = "";
    let releaseSlot: (() => void) | null = null;
    /** Opening frames still to come; null once all have. */
    let awaited: Set<LiveEvent> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectDelay = RECONNECT_DELAY_MS;
    let isPeeking = false;
    let peekInterval = PEEK_INTERVAL_MS;
    /** What this answer, and the one before it, said without a slot. */
    let peeked = "";
    let lastPeeked = "";
    let isUpdateQueued = false;
    /** Tells an attempt still waiting for its slot that it was replaced. */
    let attempt = 0;
    /** The page's user; without a `userId`, whoever the first stream was for. */
    let owner: string | null = null;
    /** Someone else logged in: nothing opens a stream again. */
    let hasEnded = false;

    const setStatus = (status: LiveStatus) => {
        for (const subscriber of [...subscribers]) {
            subscriber.onStatus?.(status);
        }
    };

    function url(): string {
        const query = new URLSearchParams();
        for (const subscriber of subscribers) {
            if (!subscriber.feed || revoked.has(subscriber)) continue;
            query.set(subscriber.feed.kind, subscriber.feed.workspaceId);
        }
        return query.size > 0 ? `/api/live?${query}` : "/api/live";
    }

    /** Closes the connection and forgets any attempt to open one. */
    function close({ keepSlot = false } = {}): void {
        attempt += 1;
        clearTimeout(timer);
        source?.close();
        source = null;
        awaited = null;
        if (keepSlot) return;
        releaseSlot?.();
        releaseSlot = null;
    }

    function fail(): void {
        close();
        isPeeking = false;
        setStatus("offline");
        timer = setTimeout(() => void open(), reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
    }

    /** The page is up to date. Without a slot it hangs up and asks again later. */
    function handleOpened(): void {
        awaited = null;
        reconnectDelay = RECONNECT_DELAY_MS;
        if (releaseSlot) return;
        close();
        isPeeking = true;
        setStatus("periodic");
        peekInterval =
            peeked === lastPeeked
                ? Math.min(peekInterval * 2, MAX_PEEK_INTERVAL_MS)
                : PEEK_INTERVAL_MS;
        lastPeeked = peeked;
        timer = setTimeout(() => void open(), peekInterval);
    }

    /** Whether the stream is for this page's user. Ends it when it is not. */
    function checkOwner(event: MessageEvent<string>): boolean {
        const ready = readyFrameSchema.safeParse(JSON.parse(event.data));
        if (!ready.success) {
            fail();
            return false;
        }
        owner ??= ready.data.userId;
        if (ready.data.userId === owner) return true;
        hasEnded = true;
        close();
        isPeeking = false;
        setStatus("offline");
        for (const subscriber of [...subscribers]) subscriber.onOtherUser?.();
        return false;
    }

    function receive(name: LiveEvent, event: MessageEvent<string>): void {
        const current = source;
        try {
            const data: unknown = JSON.parse(event.data);
            if (name === "revoked") {
                handleRevoked(revokedFrameSchema.parse(data).workspaceId, data);
            } else {
                for (const { on } of [...subscribers]) on[name]?.(data);
            }
        } catch (error) {
            // What the page shows can no longer be trusted.
            // A JSON error quotes the frame, which can be someone's text.
            reportError(
                `[live] unusable "${name}" frame`,
                error instanceof SyntaxError
                    ? new Error("The frame is not JSON")
                    : error,
                { throttleKey: `live:${name}` },
            );
            if (source === current) fail();
            return;
        }
        if (source !== current || !awaited) return;
        if (!releaseSlot) peeked += withoutReadTime(event.data);
        awaited.delete(name);
        if (awaited.size === 0) handleOpened();
    }

    function handleRevoked(workspaceId: string, data: unknown): void {
        for (const subscriber of [...subscribers]) {
            if (subscriber.feed?.workspaceId !== workspaceId) continue;
            revoked.add(subscriber);
            awaited?.delete(OPENING_FRAME[subscriber.feed.kind]);
            subscriber.on.revoked?.(data);
        }
        // The server already stopped sending it; the rest goes on.
        sourceUrl = url();
    }

    async function open(): Promise<void> {
        if (hasEnded || typeof EventSource === "undefined") {
            setStatus("offline");
            return;
        }
        close({ keepSlot: true });
        const own = attempt;
        if (!isPeeking) setStatus("connecting");

        const slot = releaseSlot ?? (await takeLiveSlot());
        if (own !== attempt) {
            if (slot !== releaseSlot) slot?.();
            return;
        }
        releaseSlot = slot;

        peeked = "";
        for (const subscriber of [...subscribers]) subscriber.onOpen?.();
        sourceUrl = url();
        const opened = new EventSource(sourceUrl);
        source = opened;
        if (slot) isPeeking = false;
        awaited = new Set<LiveEvent>([OPENING_FRAME.inbox]);
        for (const subscriber of subscribers) {
            if (!subscriber.feed || revoked.has(subscriber)) continue;
            awaited.add(OPENING_FRAME[subscriber.feed.kind]);
        }

        // Until then it could be anyone's.
        let isOwn = false;
        opened.addEventListener("ready", (event: MessageEvent<string>) => {
            if (source !== opened) return;
            isOwn = checkOwner(event);
            if (isOwn && slot) setStatus("live");
        });
        for (const name of LIVE_EVENTS) {
            opened.addEventListener(name, (event: MessageEvent<string>) => {
                if (source === opened && isOwn) receive(name, event);
            });
        }
        // The server ends every stream after a while to check access again.
        opened.addEventListener("renew", () => {
            if (source === opened) void open();
        });
        opened.onerror = () => {
            if (source === opened) fail();
        };
    }

    const openNow = () => {
        if (document.hidden || subscribers.size === 0) return;
        clearTimeout(hiddenTimer);
        if (source) return;
        reconnectDelay = RECONNECT_DELAY_MS;
        lastPeeked = "";
        void open();
    };
    const handleVisibility = () => {
        clearTimeout(hiddenTimer);
        if (!document.hidden) {
            openNow();
            return;
        }
        hiddenTimer = setTimeout(() => {
            if (hasEnded) return;
            close();
            isPeeking = false;
            setStatus("connecting");
        }, HIDDEN_GRACE_MS);
    };

    /** Runs once after a page's effects, so its subscribers share one request. */
    function update(hasNew: boolean): void {
        if (subscribers.size === 0) {
            close();
            isPeeking = false;
            owner = null;
            hasEnded = false;
            clearTimeout(hiddenTimer);
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("online", openNow);
            return;
        }
        // Adding the same listener again does nothing.
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("online", openNow);
        if (document.hidden && !source) return;
        // A new subscriber needs the opening frames, whatever is open.
        if (hasNew || url() !== sourceUrl) void open();
    }

    let hasNewSubscriber = false;
    function queueUpdate(): void {
        if (isUpdateQueued) return;
        isUpdateQueued = true;
        queueMicrotask(() => {
            const hasNew = hasNewSubscriber;
            isUpdateQueued = false;
            hasNewSubscriber = false;
            update(hasNew);
        });
    }

    return {
        /** Returns the unsubscribe. Call it from an effect, never in render. */
        subscribe(subscriber: LiveSubscriber): () => void {
            subscribers.add(subscriber);
            if (subscriber.userId && subscriber.userId !== owner) {
                // Another user's page, opened without a page load.
                owner = subscriber.userId;
                hasEnded = false;
            }
            hasNewSubscriber = true;
            queueUpdate();
            return () => {
                subscribers.delete(subscriber);
                queueUpdate();
            };
        },
    };
}

export type LiveStream = ReturnType<typeof createLiveStream>;

/** One per page. It survives client-side navigation, not a page load. */
export const liveStream: LiveStream = createLiveStream();
