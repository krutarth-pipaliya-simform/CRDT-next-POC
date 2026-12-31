/**
 * @jest-environment jsdom
 */
import type { CollabTicket } from "@/lib/collab-rooms";

import {
    getCollabTicketAction,
    type TicketRefusal,
} from "../actions/get-collab-ticket";
import {
    RETRY_MS,
    SIGNED_OUT_RETRY_MS,
    startTicketRenewal,
    type TicketedProvider,
} from "./ticket-renewal";

jest.mock("../actions/get-collab-ticket", () => ({
    getCollabTicketAction: jest.fn(),
}));

const mockAction = jest.mocked(getCollabTicketAction);
const LIFETIME = 5 * 60_000;
const RENEWAL = 3 * 60_000;
const target = { kind: "chat" as const, workspaceId: "ws1" };

const ticket = (
    token: string,
    readOnly = false,
    userId = "ada",
): CollabTicket => ({
    token,
    userId,
    lifetimeMs: LIFETIME,
    readOnly,
});
const grant = (token: string, readOnly = false, userId = "ada") => ({
    success: true as const,
    data: ticket(token, readOnly, userId),
});
const refusal = (reason: TicketRefusal) => ({
    success: false as const,
    reason,
    error: "no",
});

/** y-websocket's provider as far as renewal sees it. */
class FakeProvider implements TicketedProvider {
    params: Record<string, string> = { token: "t0", other: "x" };
    ws: TicketedProvider["ws"] = null;
    wsconnected = false;
    sent: string[] = [];
    private listeners = new Set<[string, (event: unknown) => void]>();

    connect = jest.fn();
    disconnect = jest.fn(() => this.drop(null));
    on(name: string, listener: (event: unknown) => void) {
        this.listeners.add([name, listener]);
    }
    off(name: string, listener: (event: unknown) => void) {
        this.listeners.forEach((entry) => {
            if (entry[0] === name && entry[1] === listener) {
                this.listeners.delete(entry);
            }
        });
    }
    emit(name: string, event: unknown) {
        this.listeners.forEach(
            ([n, listener]) => n === name && listener(event),
        );
    }
    open() {
        this.ws = {
            send: (data) => {
                expect(data[0]).toBe(100);
                this.sent.push(String.fromCharCode(...data.slice(1)));
            },
        };
        this.wsconnected = true;
        this.emit("status", { status: "connected" });
        this.sent = [];
    }
    /** As y-websocket does: the event first, then its own state. */
    drop(event: { code: number } | null) {
        this.emit("connection-close", event);
        this.ws = null;
        this.wsconnected = false;
    }
}

let provider: FakeProvider;
let stop: () => void;
const onTicket = jest.fn();
const onRefused = jest.fn();
const start = () => {
    stop = startTicketRenewal(provider, ticket("t0"), target, {
        onTicket,
        onRefused,
    });
};
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
    jest.useFakeTimers();
    mockAction.mockReset();
    provider = new FakeProvider();
});
afterEach(() => {
    stop();
    jest.useRealTimers();
});

it("renews over the open socket two minutes early, and goes on doing so", async () => {
    mockAction
        .mockResolvedValueOnce(grant("t1"))
        .mockResolvedValueOnce(grant("t2"));
    start();
    provider.open();

    await wait(RENEWAL - 1);
    expect(mockAction).not.toHaveBeenCalled();
    await wait(1);
    expect(mockAction).toHaveBeenCalledWith(target);
    expect(provider.params).toEqual({ token: "t1", other: "x" });
    await wait(RENEWAL);
    expect(provider.sent).toEqual(["t1", "t2"]);
    expect(provider.disconnect).not.toHaveBeenCalled();
});

it.each([-1, 1])("ignores a clock that is wrong by %i day", async (days) => {
    mockAction.mockResolvedValue(grant("t1"));
    start();
    jest.setSystemTime(Date.now() + days * 24 * 60 * 60_000);
    await wait(RENEWAL - 1);
    expect(mockAction).not.toHaveBeenCalled();
    await wait(1);
    expect(mockAction).toHaveBeenCalledTimes(1);
});

it("reports a lowered role without disconnecting", async () => {
    mockAction.mockResolvedValue(grant("t1", true));
    start();
    provider.open();
    await wait(RENEWAL);
    expect(onTicket).toHaveBeenCalledWith(ticket("t1", true));
    expect(provider.disconnect).not.toHaveBeenCalled();
});

it.each(["forbidden", "deleted"] as const)(
    "disconnects for good when refused as %s",
    async (reason) => {
        mockAction.mockResolvedValue(refusal(reason));
        start();
        provider.open();
        await wait(RENEWAL);
        expect(provider.disconnect).toHaveBeenCalledTimes(1);
        expect(onRefused).toHaveBeenCalledWith(reason);
        await wait(60 * 60_000);
        window.dispatchEvent(new Event("online"));
        expect(mockAction).toHaveBeenCalledTimes(1);
    },
);

it("disconnects after a sign-out and reconnects after the next login", async () => {
    mockAction.mockResolvedValue(refusal("signed_out"));
    start();
    provider.open();
    await wait(RENEWAL + 2 * SIGNED_OUT_RETRY_MS);
    expect(mockAction).toHaveBeenCalledTimes(3);
    expect(provider.disconnect).toHaveBeenCalledTimes(1);
    expect(onRefused.mock.calls).toEqual([["signed_out"]]);

    // Back from the tab they logged in on
    mockAction.mockResolvedValue(grant("t1"));
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(0);
    expect(provider.connect).toHaveBeenCalledTimes(1);
    expect(provider.params.token).toBe("t1");
    expect(onTicket).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
    "stops for good when someone else logged in (seen signed out first: %s)",
    async (signedOutFirst) => {
        onTicket.mockClear();
        onRefused.mockClear();
        if (signedOutFirst)
            mockAction.mockResolvedValueOnce(refusal("signed_out"));
        mockAction.mockResolvedValue(grant("bens", false, "ben"));
        start();
        provider.open();
        await wait(RENEWAL + SIGNED_OUT_RETRY_MS);

        expect(provider.params.token).toBe("t0");
        expect(provider.sent).toEqual([]);
        expect(provider.disconnect).toHaveBeenCalled();
        expect(provider.connect).not.toHaveBeenCalled();
        expect(onTicket).not.toHaveBeenCalled();
        expect(onRefused).toHaveBeenLastCalledWith("other_user");
        const asked = mockAction.mock.calls.length;
        await wait(60 * 60_000);
        expect(mockAction).toHaveBeenCalledTimes(asked);
    },
);

it.each([
    ["a failed request", () => Promise.reject(new Error("offline"))],
    ["a server not set up", () => Promise.resolve(refusal("unavailable"))],
])("retries after %s, never treating it as a refusal", async (_, answer) => {
    mockAction.mockImplementation(answer);
    start();
    provider.open();
    await wait(RENEWAL + 3 * RETRY_MS);
    expect(mockAction).toHaveBeenCalledTimes(4);
    expect(onRefused).not.toHaveBeenCalled();
    expect(provider.disconnect).not.toHaveBeenCalled();

    mockAction.mockReset().mockResolvedValue(grant("t1"));
    window.dispatchEvent(new Event("online"));
    await wait(0);
    expect(provider.sent).toEqual(["t1"]);
});

it("asks at once when the server closed the socket for its ticket", async () => {
    mockAction.mockResolvedValue(grant("t1"));
    start();
    provider.open();
    provider.drop({ code: 1006 });
    await wait(0);
    expect(mockAction).not.toHaveBeenCalled();

    provider.open();
    provider.drop({ code: 4401 });
    await wait(0);
    expect(provider.params.token).toBe("t1");
});

it("backs off while connections are refused, as when the server is down", async () => {
    mockAction.mockImplementation(async () => grant("t1"));
    start();
    for (let second = 0; second < 150; second += 2.5) {
        provider.drop({ code: 1006 });
        await wait(2500);
    }
    // At 0, 20, 60 and 120 s
    expect(mockAction).toHaveBeenCalledTimes(4);
});

it("sends the current ticket to a socket opened with the previous one", async () => {
    mockAction.mockResolvedValue(grant("t1"));
    start();
    const send = jest.fn();
    await wait(RENEWAL);
    provider.ws = { send };
    provider.wsconnected = true;
    provider.emit("status", { status: "connected" });
    expect(send).toHaveBeenCalledTimes(1);
});

it("does nothing once stopped, even with a request in flight", async () => {
    let answer: (result: ReturnType<typeof grant>) => void = () => {};
    mockAction.mockReturnValue(
        new Promise((resolve) => {
            answer = resolve;
        }),
    );
    start();
    await wait(RENEWAL);
    stop();
    answer(grant("t1"));
    await wait(LIFETIME);
    expect(provider.params.token).toBe("t0");
    expect(mockAction).toHaveBeenCalledTimes(1);
});
