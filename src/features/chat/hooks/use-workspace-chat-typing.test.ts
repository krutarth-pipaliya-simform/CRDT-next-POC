/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import {
    applyAwarenessUpdate,
    Awareness,
    encodeAwarenessUpdate,
    removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";

import { TYPING_TIMEOUT_MS } from "../types";
import { useWorkspaceChat } from "./use-workspace-chat";

jest.mock("../actions/refresh-messages", () => ({
    refreshMessagesAction: jest.fn().mockResolvedValue(null),
}));
jest.mock("../actions/send-message", () => ({
    sendMessageAction: jest.fn(() => new Promise(() => {})),
}));
jest.mock("../actions/mark-chat-read", () => ({
    markChatReadAction: jest.fn().mockResolvedValue({ success: false }),
}));
jest.mock("@/features/collab/hooks/use-collab-ticket-renewal", () => ({
    useCollabTicketRenewal: jest.fn(),
}));

/** The provider's surface the hook uses: a real awareness, no socket. */
class FakeProvider {
    static last: FakeProvider;
    awareness: Awareness;
    on = jest.fn();
    off = jest.fn();
    connect = jest.fn();
    disconnect = jest.fn();
    destroy = jest.fn();
    constructor(
        _url: string,
        _room: string,
        readonly doc: Y.Doc,
    ) {
        this.awareness = new Awareness(doc);
        FakeProvider.last = this;
    }
}
jest.mock("y-websocket", () => ({
    get WebsocketProvider() {
        return FakeProvider;
    },
}));

const props = {
    workspaceId: "w1",
    initialMessages: [],
    initialReadReceipts: [],
    currentUser: { id: "u1", name: "Ada" },
    canPost: true,
    isViewingLatest: false,
    collabTicket: {
        token: "t",
        userId: "u1",
        lifetimeMs: 1000,
        readOnly: false,
    },
};

const open = () => renderHook(() => useWorkspaceChat(props)).result;
const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms));

/** Ben, on another machine whose clock is off by `clockOffset`. */
function ben(clockOffset: number) {
    const remote = new Awareness(new Y.Doc());
    const send = () =>
        act(() =>
            applyAwarenessUpdate(
                FakeProvider.last.awareness,
                encodeAwarenessUpdate(remote, [remote.clientID]),
                "remote",
            ),
        );
    const publish = (typingAt: number) => {
        remote.setLocalState({
            user: { id: "u2", name: "Ben" },
            typing: { typingAt },
        });
        send();
    };
    return {
        type: () => publish(Date.now() + clockOffset),
        stop: () => publish(0),
        /** y-protocols repeats an unchanged state every 15 s. */
        repeat: () => {
            remote.setLocalState(remote.getLocalState());
            send();
        },
        leave: () =>
            act(() =>
                removeAwarenessStates(
                    FakeProvider.last.awareness,
                    [remote.clientID],
                    "remote",
                ),
            ),
    };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    FakeProvider.last.awareness.destroy();
    jest.useRealTimers();
});

describe.each([
    ["right", 0],
    ["five seconds slow", -5_000],
    ["five minutes fast", 300_000],
])("a peer whose clock is %s", (_, clockOffset) => {
    it("types until the pings end", () => {
        const chat = open();
        const typing = () => chat.current.typingUsers.map(({ id }) => id);
        const peer = ben(clockOffset);
        peer.stop();
        expect(typing()).toEqual([]);

        peer.type();
        expect(typing()).toEqual(["u2"]);
        pass(TYPING_TIMEOUT_MS - 1_000);
        peer.type();
        pass(TYPING_TIMEOUT_MS - 1_000);
        expect(typing()).toEqual(["u2"]);
        pass(2_000);
        expect(typing()).toEqual([]);

        peer.repeat();
        expect(typing()).toEqual([]);
    });

    it("stops at once on sending or leaving, and a reconnect is no ping", () => {
        const chat = open();
        const peer = ben(clockOffset);
        peer.type();
        peer.stop();
        expect(chat.current.typingUsers).toEqual([]);

        peer.type();
        expect(chat.current.typingUsers).toHaveLength(1);
        peer.leave();
        expect(chat.current.typingUsers).toEqual([]);
        pass(TYPING_TIMEOUT_MS);
        peer.repeat();
        expect(chat.current.participants).toHaveLength(2);
        expect(chat.current.typingUsers).toEqual([]);
    });
});

it("takes its own ping back after a pause, and at once on sending", () => {
    const chat = open();
    const typingAt = () =>
        FakeProvider.last.awareness.getLocalState()?.typing.typingAt;

    act(() => chat.current.notifyTyping());
    expect(typingAt()).toBe(Date.now());
    pass(TYPING_TIMEOUT_MS);
    expect(typingAt()).toBe(0);

    act(() => chat.current.notifyTyping());
    expect(typingAt()).toBe(Date.now());
    act(() => void chat.current.sendMessage("hi"));
    expect(typingAt()).toBe(0);
});
