/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";

import { useWorkspaceChat } from "./use-workspace-chat";

jest.mock("../actions/refresh-messages", () => ({
    refreshMessagesAction: jest.fn().mockResolvedValue(null),
}));
jest.mock("../actions/send-message", () => ({ sendMessageAction: jest.fn() }));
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

it("lists only peers whose awareness is well-formed, and who types", () => {
    const { result } = renderHook(() => useWorkspaceChat(props));
    const typing = { typingAt: Date.now() };
    act(() => {
        const { awareness } = FakeProvider.last;
        const states = awareness.getStates();
        states.set(1, { user: { id: "ben", name: "Ben" }, typing });
        states.set(2, { user: { id: "gus", name: { a: 1 } }, typing });
        states.set(3, { user: { id: { a: 1 }, name: "Gus" }, typing });
        states.set(4, { user: { id: "cy", name: "Cy", color: {} }, typing });
        awareness.emit("change", [
            { added: [1, 2, 3, 4], updated: [], removed: [] },
            null,
        ]);
    });
    expect(result.current.participants.map(({ name }) => name)).toEqual([
        "Ada",
        "Ben",
    ]);
    expect(result.current.typingUsers.map(({ id }) => id)).toEqual(["ben"]);
    FakeProvider.last.awareness.destroy();
});
