/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Awareness } from "y-protocols/awareness";
import type { Doc } from "yjs";

import { startTicketRenewal } from "@/features/collab/lib/ticket-renewal";
import { WorkspacePresence } from "@/features/presence/components/workspace-presence";
import { IDLE_AFTER_MS } from "@/features/presence/lib/resolve-presence";
import type { CollabTicket } from "@/lib/collab-rooms";

const router = { refresh: jest.fn() };
jest.mock("next/navigation", () => ({ useRouter: () => router }));
jest.mock("@/features/collab/lib/ticket-renewal", () => ({
    startTicketRenewal: jest.fn(),
}));

/** The room, without a socket: the tests write the peers' states. */
class FakeProvider {
    static last: FakeProvider | null = null;
    awareness: Awareness;
    connect = jest.fn();
    destroy = jest.fn();
    on = jest.fn();
    constructor(
        readonly url: string,
        readonly room: string,
        doc: Doc,
        readonly options: unknown,
    ) {
        this.awareness = new Awareness(doc);
        FakeProvider.last = this;
    }
}
jest.mock("y-websocket", () => ({
    WebsocketProvider: function WebsocketProvider(
        ...args: ConstructorParameters<typeof FakeProvider>
    ) {
        return new FakeProvider(...args);
    },
}));

const stopRenewal = jest.fn();
const ticket = { token: "t1" } as CollabTicket;
const members = [
    { id: "u1", name: "Ada" },
    { id: "u2", name: "Ben" },
    { id: "u3", name: "Cy" },
];

beforeEach(() => {
    jest.useFakeTimers();
    FakeProvider.last = null;
    jest.mocked(startTicketRenewal).mockReturnValue(stopRenewal);
});
afterEach(() => jest.useRealTimers());

const roster = (props: { ticket?: CollabTicket | null; max?: number } = {}) => (
    <WorkspacePresence
        workspaceId="w1"
        currentUserId="u1"
        status="AVAILABLE"
        statusAt={100}
        ticket={ticket}
        members={members}
        href={null}
        {...props}
    />
);
const room = () => {
    if (!FakeProvider.last) throw new Error("The room was not opened");
    return FakeProvider.last;
};
/** Another tab or person in the room. */
const peer = (clientId: number, presence: unknown) =>
    act(() => {
        const { awareness } = room();
        awareness.states.set(clientId, { presence });
        awareness.emit("change", [{}, "remote"]);
    });
const label = () => screen.getByRole("img").getAttribute("aria-label");

it("shows who is in the room, and nobody who is not a member", () => {
    const { unmount } = render(roster());
    expect(room().room).toContain("w1");
    expect(room().options).toMatchObject({ params: { token: "t1" } });
    expect(room().connect).toHaveBeenCalled();
    expect(label()).toBe("Online: Ada (Available). 2 offline.");

    peer(2, { userId: "u2", status: "BUSY", statusAt: 1, idle: false });
    peer(3, { userId: "stranger", status: "BUSY", statusAt: 1, idle: false });
    peer(4, "nonsense");
    expect(label()).toBe("Online: Ada (Available), Ben (Busy). 1 offline.");
    expect(screen.getByText("2 online")).toBeInTheDocument();

    const { destroy } = room();
    unmount();
    expect(stopRenewal).toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
});

it("reads as away after a while without input, until the person is back", () => {
    render(roster());
    act(() => jest.advanceTimersByTime(IDLE_AFTER_MS + 60_000));
    expect(label()).toContain("Ada (Away)");
    expect(room().awareness.getLocalState()?.presence).toMatchObject({
        idle: true,
    });
    fireEvent.keyDown(window);
    expect(label()).toContain("Ada (Available)");
});

it("reloads once for a status chosen in another tab", () => {
    render(roster());
    const other = { userId: "u1", status: "BUSY", idle: false };
    peer(2, { ...other, statusAt: 50 });
    expect(router.refresh).not.toHaveBeenCalled();
    peer(2, { ...other, statusAt: 200 });
    peer(2, { ...other, statusAt: 200 });
    expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("shows only yourself when the room cannot be opened", () => {
    render(roster({ ticket: null, max: 2 }));
    expect(FakeProvider.last).toBeNull();
    expect(label()).toBe("Online: Ada (Available). 2 offline.");
    expect(screen.getByText("+1")).toBeInTheDocument();
});
