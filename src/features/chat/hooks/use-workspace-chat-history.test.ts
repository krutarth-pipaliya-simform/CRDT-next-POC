/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import {
    Awareness,
    applyAwarenessUpdate,
    encodeAwarenessUpdate,
    removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";

import {
    refreshMessagesAction,
    type RefreshedMessages,
} from "../actions/refresh-messages";
import {
    sendMessageAction,
    type SendMessageResult,
} from "../actions/send-message";
import type { ChatMessage } from "../types";
import { useWorkspaceChat } from "./use-workspace-chat";

jest.mock("../actions/refresh-messages", () => ({
    refreshMessagesAction: jest.fn(),
}));
jest.mock("../actions/send-message", () => ({ sendMessageAction: jest.fn() }));
jest.mock("../actions/mark-chat-read", () => ({
    markChatReadAction: jest.fn(),
}));
jest.mock("@/features/collab/hooks/use-collab-ticket-renewal", () => ({
    useCollabTicketRenewal: jest.fn(),
}));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));

/** The provider's surface the hook uses: a real awareness, no socket. */
class FakeProvider {
    static last: FakeProvider;
    awareness: Awareness;
    synced = false;
    isInRoom = false;
    isDestroyed = false;
    private onSync = new Set<(isSynced: boolean) => void>();
    constructor(
        _url: string,
        _room: string,
        readonly doc: Y.Doc,
    ) {
        this.awareness = new Awareness(doc);
        FakeProvider.last = this;
    }
    on(name: string, listener: (isSynced: boolean) => void) {
        if (name === "sync") this.onSync.add(listener);
    }
    off(_name: string, listener: (isSynced: boolean) => void) {
        this.onSync.delete(listener);
    }
    connect() {
        this.isInRoom = true;
    }
    disconnect() {
        this.isInRoom = false;
    }
    destroy() {
        this.isInRoom = false;
        this.isDestroyed = true;
    }
    sync() {
        this.synced = true;
        this.onSync.forEach((listener) => listener(true));
    }
}
jest.mock("y-websocket", () => ({
    get WebsocketProvider() {
        return FakeProvider;
    },
}));

const send = jest.mocked(sendMessageAction);
const refresh = jest.mocked(refreshMessagesAction);
const ID = "0".repeat(32);

const message = (id: string, second: number, body = id): ChatMessage => ({
    id,
    body,
    createdAt: new Date(second * 1000).toISOString(),
    author: { id: "u2", name: "Bo", image: null },
    attachment: null,
    deliveryState: "sent",
});
const broadcastOf = ({ id, body, createdAt, author }: ChatMessage) => ({
    id,
    body,
    createdAt,
    author,
    attachment: null,
});

const answerOf = (
    recent: ChatMessage[],
    confirmed: ChatMessage[] = [],
): RefreshedMessages => ({ recent, confirmed });

const none: [] = [];
const currentUser = { id: "u1", name: "Ada" };
const collabTicket = {
    token: "t",
    userId: "u1",
    lifetimeMs: 100_000,
    readOnly: false,
};
const open = (history: ChatMessage[] = none) =>
    renderHook(
        (initialMessages: ChatMessage[]) =>
            useWorkspaceChat({
                workspaceId: "w1",
                initialMessages,
                initialReadReceipts: none,
                currentUser,
                canPost: true,
                isViewingLatest: false,
                collabTicket,
            }),
        { initialProps: history },
    );
type Chat = ReturnType<typeof open>["result"];
const shown = (chat: Chat) => chat.current.messages.map(({ body }) => body);
const sync = () => act(async () => FakeProvider.last.sync());

beforeEach(() => {
    jest.useFakeTimers();
    send.mockReset();
    refresh.mockReset().mockResolvedValue(null);
    jest.spyOn(console, "error").mockImplementation();
});
afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe("leaving while a message is being stored", () => {
    it("announces it to the room before going", async () => {
        let store: (result: SendMessageResult) => void = () => {};
        send.mockReturnValue(new Promise((resolve) => (store = resolve)));
        const { result, unmount } = open();
        act(() => void result.current.sendMessage("hi"));
        const { last } = FakeProvider;
        const wasInRoom: boolean[] = [];
        last.doc.on("update", () => wasInRoom.push(last.isInRoom));

        unmount();
        expect(last.isInRoom).toBe(true);
        expect(last.isDestroyed).toBe(false);
        store({ success: true, data: broadcastOf(message("m1", 1)) });
        await jest.advanceTimersByTimeAsync(0);
        expect(wasInRoom).toEqual([true]);
        expect(last.isInRoom).toBe(false);
        expect(last.isDestroyed).toBe(true);
    });

    it("announces the queued ones after a refused one too", async () => {
        send.mockRejectedValue(new TypeError("Failed to fetch"));
        const { result, unmount } = open();
        await act(() => result.current.sendMessage("one"));
        await act(() => result.current.sendMessage("two"));

        let refuse: (result: SendMessageResult) => void = () => {};
        send.mockReset()
            .mockReturnValueOnce(new Promise((resolve) => (refuse = resolve)))
            .mockResolvedValue({
                success: true,
                data: broadcastOf(message("m2", 2)),
            });
        act(() => void window.dispatchEvent(new Event("online")));
        const { last } = FakeProvider;
        const wasInRoom: boolean[] = [];
        last.doc.on("update", () => wasInRoom.push(last.isInRoom));
        unmount();
        refuse({ success: false, error: "No" });
        await jest.advanceTimersByTimeAsync(0);
        expect(wasInRoom).toEqual([true]);
        expect(last.isInRoom).toBe(false);
    });

    it("goes at once when there is none", () => {
        const { unmount } = open();
        unmount();
        expect(FakeProvider.last.isInRoom).toBe(false);
        expect(FakeProvider.last.isDestroyed).toBe(true);
    });
});

describe("a refreshed page", () => {
    it("adds, updates and removes, and keeps the order", () => {
        const { result, rerender } = open([message("a", 1), message("c", 3)]);
        rerender([message("b", 2), message("c", 3, "c2"), message("d", 4)]);
        expect(shown(result)).toEqual(["b", "c2", "d"]);
        // Access may have ended; what is shown stays.
        rerender([]);
        expect(shown(result)).toEqual(["b", "c2", "d"]);
    });

    it("keeps older messages that no longer fit in the history", () => {
        const page = (from: number) =>
            Array.from({ length: 50 }, (_, i) =>
                message(`m${from + i}`, from + i),
            );
        const { result, rerender } = open(page(1));
        rerender(page(11));
        expect(result.current.messages).toHaveLength(60);
    });

    it("keeps a failed message, once", async () => {
        send.mockRejectedValue(new TypeError("Failed to fetch"));
        const { result, rerender } = open([message("a", 1)]);
        await act(() => result.current.sendMessage("mine"));
        const input = send.mock.calls[0][0] as FormData;
        // It was stored after all; only the answer got lost.
        const stored = message(String(input.get("messageId")), 2, "mine");
        rerender([message("a", 1), stored]);
        expect(shown(result)).toEqual(["a", "mine"]);
        expect(result.current.messages[1].deliveryState).toBe("failed");
    });
});

describe("reading again", () => {
    it("adds what the room missed on every sync, from the oldest on screen", async () => {
        const { result } = open([message("a", 1), message("c", 3)]);
        refresh.mockResolvedValue(
            answerOf([message("a", 1), message("b", 2), message("c", 3)]),
        );
        await sync();
        expect(refresh).toHaveBeenLastCalledWith({
            workspaceId: "w1",
            userId: "u1",
            since: message("a", 1).createdAt,
            unconfirmedIds: [],
        });
        expect(shown(result)).toEqual(["a", "b", "c"]);

        const before = result.current.messages;
        await sync();
        expect(refresh).toHaveBeenCalledTimes(2);
        // The same list, so nothing re-renders or scrolls.
        expect(result.current.messages).toBe(before);
    });

    it("tries again after a failed request", async () => {
        const { result } = open();
        refresh
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockResolvedValue(answerOf([message("a", 1)]));
        await sync();
        await act(() => jest.advanceTimersByTimeAsync(5_000));
        expect(shown(result)).toEqual(["a"]);
    });

    it("takes out what was deleted, though the room still has it", async () => {
        const { result } = open([message("a", 1)]);
        const inRoom = FakeProvider.last.doc.getArray("messages");
        act(() => inRoom.push([broadcastOf(message(ID, 2, "gone"))]));
        expect(shown(result)).toEqual(["a", "gone"]);

        refresh.mockResolvedValue(answerOf([message("a", 1)]));
        await sync();
        act(() => inRoom.push([broadcastOf(message("c", 3))]));
        expect(shown(result)).toEqual(["a", "c"]);
    });

    it("lets no room entry decide what is read, and drops a forged one", async () => {
        const { result } = open([message("a", 100)]);
        const inRoom = FakeProvider.last.doc.getArray("messages");
        act(() =>
            inRoom.push([
                broadcastOf(message("forged", 1)),
                broadcastOf(message("older", 2)),
            ]),
        );
        // Taken back out of the room, it is still on screen.
        act(() => inRoom.delete(0, 1));
        refresh.mockResolvedValue(
            answerOf([message("a", 100)], [message("older", 2)]),
        );
        await sync();
        expect(refresh).toHaveBeenLastCalledWith(
            expect.objectContaining({
                since: message("a", 100).createdAt,
                unconfirmedIds: ["forged", "older"],
            }),
        );
        expect(shown(result)).toEqual(["older", "a"]);
    });

    it("keeps a message that arrived while it was reading", async () => {
        const { result } = open([message("a", 1)]);
        let answer: (stored: RefreshedMessages) => void = () => {};
        refresh.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        await sync();
        act(() =>
            FakeProvider.last.doc
                .getArray("messages")
                .push([broadcastOf(message("b", 2))]),
        );
        await act(async () => answer(answerOf([message("a", 1)])));
        expect(shown(result)).toEqual(["a", "b"]);
    });

    it("keeps everything when the answer is a refusal", async () => {
        const { result } = open([message("a", 1)]);
        await sync();
        expect(shown(result)).toEqual(["a"]);
    });

    it("reads again once someone has left", async () => {
        const { result } = open();
        await sync();
        const { awareness } = FakeProvider.last;
        const peer = new Awareness(new Y.Doc());
        peer.setLocalState({ user: { id: "u2", name: "Bo" } });
        act(() =>
            applyAwarenessUpdate(
                awareness,
                encodeAwarenessUpdate(peer, [peer.clientID]),
                "peer",
            ),
        );
        refresh.mockResolvedValue(answerOf([message("last words", 1)]));
        act(() => removeAwarenessStates(awareness, [peer.clientID], "peer"));
        await act(() => jest.advanceTimersByTimeAsync(2_000));
        expect(shown(result)).toEqual(["last words"]);
        peer.destroy();
    });
});
