/**
 * @jest-environment jsdom
 */
import { LIVE_SLOTS } from "@/lib/live-slots";
import {
    createLiveStream,
    HIDDEN_GRACE_MS,
    MAX_PEEK_INTERVAL_MS,
    PEEK_INTERVAL_MS,
    type LiveSubscriber,
} from "@/lib/live-stream";
import { FakeEventSource } from "@/test/fake-event-source";
import { fakeLocks } from "@/test/fake-locks";

const board = { kind: "board", workspaceId: "w1" } as const;
const open = () => FakeEventSource.instances.filter((s) => !s.isClosed);
const count = () => FakeEventSource.instances.length;
const latest = () => FakeEventSource.latest();
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

const undo: (() => void)[] = [];
function page() {
    const stream = createLiveStream();
    return (subscriber: Partial<LiveSubscriber> = {}) => {
        const unsubscribe = stream.subscribe({ on: {}, ...subscriber });
        undo.push(unsubscribe);
        return unsubscribe;
    };
}

function setHidden(hidden: boolean) {
    Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => hidden,
    });
    document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
    jest.useFakeTimers();
    FakeEventSource.instances = [];
    Object.assign(globalThis, { EventSource: FakeEventSource });
    fakeLocks.install();
});
afterEach(async () => {
    undo.splice(0).forEach((unsubscribe) => unsubscribe());
    await wait();
    setHidden(false);
    fakeLocks.uninstall();
    jest.useRealTimers();
});

describe("one connection per page", () => {
    it("carries everything the page's subscribers need", async () => {
        const subscribe = page();
        const inbox = jest.fn();
        const tasks = jest.fn();
        subscribe({ on: { inbox } });
        subscribe({ feed: board, on: { tasks } });
        await wait();
        expect(count()).toBe(1);
        expect(latest().url).toBe("/api/live?board=w1");

        latest().emit("inbox", { unreadCount: 1 });
        latest().emit("tasks", { tasks: [] });
        expect(inbox).toHaveBeenCalledWith({ unreadCount: 1 });
        expect(tasks).toHaveBeenCalledWith({ tasks: [] });
    });

    it("is replaced when what the page needs changes, and closed at the end", async () => {
        const subscribe = page();
        const leave = subscribe();
        await wait();
        expect(latest().url).toBe("/api/live");
        const leaveBoard = subscribe({ feed: board });
        await wait();
        expect(latest().url).toBe("/api/live?board=w1");
        leaveBoard();
        await wait();
        expect(latest().url).toBe("/api/live");
        expect(open()).toHaveLength(1);
        leave();
        await wait();
        expect(open()).toHaveLength(0);
        expect(fakeLocks.held.size).toBe(0);
        window.dispatchEvent(new Event("online"));
        await wait(60_000);
        expect(count()).toBe(3);
    });

    it("says so where the browser has no EventSource", async () => {
        Reflect.deleteProperty(globalThis, "EventSource");
        const onStatus = jest.fn();
        page()({ onStatus });
        await wait();
        expect(onStatus).toHaveBeenLastCalledWith("offline");
    });
});

describe("a stream that ends", () => {
    it("comes back with a growing delay, and at once when back online", async () => {
        const onStatus = jest.fn();
        page()({ onStatus });
        await wait();
        latest().emit("ready", {});
        expect(onStatus).toHaveBeenLastCalledWith("live");
        latest().onerror?.();
        expect(onStatus).toHaveBeenLastCalledWith("offline");
        // Others may use the slot meanwhile.
        await wait();
        expect(fakeLocks.held.size).toBe(0);
        await wait(2_000);
        expect(count()).toBe(2);

        latest().onerror?.();
        await wait(3_900);
        expect(count()).toBe(2);
        window.dispatchEvent(new Event("online"));
        await wait();
        expect(count()).toBe(3);
        await wait(60_000);
        expect(count()).toBe(3);
    });

    it.each([
        ["nothing", []],
        ["only the inbox", ["inbox"]],
    ])(
        "keeps slowing down while streams open with %s and end",
        async (_what, frames) => {
            page()({ feed: board });
            await wait();
            for (const delay of [2_000, 4_000, 8_000, 16_000]) {
                const before = count();
                latest().emit("ready", {});
                frames.forEach((name) => latest().emit(name, {}));
                latest().onerror?.();
                await wait(delay - 1);
                expect(count()).toBe(before);
                await wait(1);
                expect(count()).toBe(before + 1);
            }
            // The whole state arrived: the next failure is a new one.
            latest().emit("inbox", {});
            latest().emit("board", {});
            const before = count();
            latest().onerror?.();
            await wait(2_000);
            expect(count()).toBe(before + 1);
        },
    );

    it("tells subscribers before each request for the current state", async () => {
        const onOpen = jest.fn(() => count());
        page()({ onOpen });
        await wait();
        latest().emit("renew", {});
        await wait();
        expect(onOpen.mock.results.map(({ value }) => value)).toEqual([0, 1]);
    });

    it("starts over after a frame it cannot use", async () => {
        const spy = jest.spyOn(console, "error").mockImplementation(() => {});
        page()({
            on: {
                inbox: () => {
                    throw new Error("unreadable");
                },
            },
        });
        await wait();
        latest().emit("inbox", {});
        expect(open()).toHaveLength(0);
        await wait(2_000);
        expect(open()).toHaveLength(1);
        spy.mockRestore();
    });

    it("opens a new one at once on renew", async () => {
        page()();
        await wait();
        latest().emit("renew", {});
        await wait();
        expect(count()).toBe(2);
        expect(open()).toHaveLength(1);
    });

    it("keeps the rest, and stops asking, when a workspace is revoked", async () => {
        const subscribe = page();
        const revoked = jest.fn();
        const other = jest.fn();
        subscribe({ on: { revoked: other } });
        subscribe({ feed: board, on: { revoked } });
        await wait();
        latest().emit("revoked", { workspaceId: "w1" });
        expect(revoked).toHaveBeenCalledTimes(1);
        expect(other).not.toHaveBeenCalled();
        expect(latest().isClosed).toBe(false);
        latest().emit("renew", {});
        await wait();
        expect(latest().url).toBe("/api/live");
    });
});

describe("a hidden page", () => {
    it("lets go after a grace period and catches up when shown", async () => {
        page()();
        await wait();
        setHidden(true);
        await wait(HIDDEN_GRACE_MS - 1);
        expect(open()).toHaveLength(1);
        await wait(1);
        expect(open()).toHaveLength(0);
        expect(fakeLocks.held.size).toBe(0);
        window.dispatchEvent(new Event("online"));
        await wait(60_000);
        expect(count()).toBe(1);

        setHidden(false);
        await wait();
        expect(open()).toHaveLength(1);
    });

    it("keeps its stream through a quick look at another tab", async () => {
        page()();
        await wait();
        setHidden(true);
        setHidden(false);
        await wait(HIDDEN_GRACE_MS);
        expect(count()).toBe(1);
        expect(open()).toHaveLength(1);
    });

    it("does not start one until it is shown", async () => {
        setHidden(true);
        page()();
        await wait(60_000);
        expect(count()).toBe(0);
        setHidden(false);
        await wait();
        expect(count()).toBe(1);
    });
});

describe("more visible windows than slots", () => {
    it("asks for the current state every few seconds until a slot is free", async () => {
        const leave = [];
        for (let i = 0; i < LIVE_SLOTS; i += 1) leave.push(page()());
        await wait();
        const onStatus = jest.fn();
        page()({ feed: board, onStatus });
        await wait();
        expect(open()).toHaveLength(LIVE_SLOTS + 1);

        // Not before everything has arrived.
        latest().emit("ready", {});
        latest().emit("inbox", {});
        expect(latest().isClosed).toBe(false);
        latest().emit("board", {});
        expect(latest().isClosed).toBe(true);
        expect(onStatus).toHaveBeenLastCalledWith("periodic");

        onStatus.mockClear();
        await wait(PEEK_INTERVAL_MS);
        expect(open()).toHaveLength(LIVE_SLOTS + 1);
        latest().emit("inbox", {});
        // Losing access counts as an answer too.
        latest().emit("revoked", { workspaceId: "w1" });
        expect(open()).toHaveLength(LIVE_SLOTS);
        expect(onStatus.mock.calls).toEqual([["periodic"]]);

        leave[0]?.();
        await wait();
        await wait(PEEK_INTERVAL_MS);
        latest().emit("ready", {});
        latest().emit("inbox", {});
        expect(open()).toHaveLength(LIVE_SLOTS);
        expect(onStatus).toHaveBeenLastCalledWith("live");
    });

    it("asks less often while nothing changes", async () => {
        for (let i = 0; i < LIVE_SLOTS; i += 1) page()();
        page()({ feed: board });
        await wait();
        let asOf = 0;
        /** Answers with `title` and returns how long until the next request. */
        async function answer(title: string): Promise<number> {
            // The time of the read is not a change.
            latest().emit("inbox", { unreadCount: 0, asOf: (asOf += 1) });
            latest().emit("board", { tasks: [title] });
            const before = count();
            for (let ms = 500; ms <= 60_000; ms += 500) {
                await wait(500);
                if (count() > before) return ms;
            }
            return Infinity;
        }
        expect(await answer("a")).toBe(PEEK_INTERVAL_MS);
        expect(await answer("a")).toBe(MAX_PEEK_INTERVAL_MS);
        expect(await answer("a")).toBe(MAX_PEEK_INTERVAL_MS);
        expect(await answer("b")).toBe(PEEK_INTERVAL_MS);
        expect(MAX_PEEK_INTERVAL_MS).toBeLessThanOrEqual(10_000);
    });
});
