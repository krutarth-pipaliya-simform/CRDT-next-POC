/**
 * The collaboration server's room rules (`server/src/services`), driven
 * through fake sockets: real y-websocket and Yjs, no network.
 */
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";

import {
    Awareness,
    applyAwarenessUpdate,
    encodeAwarenessUpdate,
} from "y-protocols/awareness";
import * as Y from "yjs";

import { signCollabTicket } from "@/lib/collab-token";

import {
    getCollabMetrics,
    joinRoom,
} from "../../../server/src/services/ws-service";

jest.mock("../../../server/src/config/env", () => ({
    envConfig: { collabSecret: "test-secret", roomIdleMs: 600_000 },
}));

const LIFETIME = 300_000;

let room: string;
let roomCount = 0;
let tabs: Awareness[] = [];

/** The server's end of a socket; `send` is what the browser would receive. */
class FakeSocket extends EventEmitter {
    readyState = 1;
    send = jest.fn();
    ping() {
        this.emit("pong");
    }
    closedWith: number | undefined;
    close(code?: number) {
        this.closedWith ??= code;
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.emit("close");
    }
    receive(message: Uint8Array) {
        this.emit("message", message);
    }
}

function join(
    userId: string,
    readOnly = false,
    socket = new FakeSocket(),
): FakeSocket {
    joinRoom(
        // `ws` sockets cannot be built without a connection.
        socket as unknown as Parameters<typeof joinRoom>[0],
        {} as IncomingMessage,
        room,
        { userId, readOnly, expiresAt: Date.now() + LIFETIME },
    );
    return socket;
}

function frame(type: number[], body: Uint8Array): Uint8Array {
    if (body.length > 127) throw new Error("frame() writes one length byte");
    return Uint8Array.from([...type, body.length, ...body]);
}

/** A browser tab: its own awareness, as the hooks publish it. */
function tab(userId: string) {
    const awareness = new Awareness(new Y.Doc());
    awareness.setLocalState(
        room.startsWith("presence:")
            ? { presence: { userId } }
            : { user: { id: userId } },
    );
    tabs.push(awareness);
    return {
        id: awareness.clientID,
        announce: () =>
            frame([1], encodeAwarenessUpdate(awareness, [awareness.clientID])),
    };
}

/** What a newcomer is told: the document text and the client ids present. */
function look() {
    const socket = join("observer", true);
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    tabs.push(awareness);
    socket.receive(frame([0, 0], Y.encodeStateVector(doc)));
    for (const [message] of socket.send.mock.calls as [Uint8Array][]) {
        const body = message.slice(message[0] === 1 ? 2 : 3);
        if (message[0] === 1) applyAwarenessUpdate(awareness, body, null);
        else if (message[1] === 1) Y.applyUpdate(doc, body);
    }
    socket.close();
    return {
        text: doc.getText("default").toString(),
        present: Array.from(awareness.getStates().keys())
            .filter((id) => id !== doc.clientID)
            .sort(),
    };
}

beforeEach(() => {
    jest.useFakeTimers();
});
afterEach(() => {
    tabs.forEach((awareness) => awareness.destroy());
    tabs = [];
    jest.clearAllTimers();
    jest.useRealTimers();
});

describe.each(["ws:doc", "chat:ws", "presence:ws"])("room %s", (kind) => {
    beforeEach(() => {
        room = `${kind}-${++roomCount}`;
    });

    it("drops a tab's entry with its own socket, though a neighbour echoed it first", () => {
        const first = tab("ada");
        const second = tab("ada");
        const socket1 = join("ada");
        socket1.receive(first.announce());
        // BroadcastChannel is faster than tab 2's socket.
        socket1.receive(second.announce());
        const socket2 = join("ada");
        socket2.receive(second.announce());
        expect(look().present).toEqual([first.id, second.id].sort());

        socket2.close();
        expect(look().present).toEqual([first.id]);
    });

    it("moves an entry to its owner's new socket after a reconnect", () => {
        const mine = tab("ada");
        const old = join("ada");
        old.receive(mine.announce());
        const fresh = join("ada");
        fresh.receive(mine.announce());

        old.close();
        expect(look().present).toEqual([mine.id]);
        fresh.close();
        expect(look().present).toEqual([]);
    });

    it("refuses a teammate's client id and a state in their name", () => {
        const ada = tab("ada");
        join("ada").receive(ada.announce());

        const ben = join("ben");
        ben.receive(ada.announce());
        ben.receive(tab("ada").announce());
        expect(look().present).toEqual([ada.id]);
        ben.close();
        expect(look().present).toEqual([ada.id]);
    });
});

const edit = (text: string) => {
    const doc = new Y.Doc();
    doc.getText("default").insert(0, text);
    return frame([0, 2], Y.encodeStateAsUpdate(doc));
};

it("takes edits, a rename included, from members but not from guests", () => {
    room = `ws:doc-${++roomCount}`;
    join("ben").receive(edit("member"));
    join("guest", true).receive(edit("guest"));
    expect(look().text).toBe("member");
});

describe("a ticket's lifetime", () => {
    /** The message the browser sends over the open socket to renew. */
    const renewal = (
        userId: string,
        { access = "read-write", secret = "test-secret", name = room } = {},
    ) => {
        const { token } = signCollabTicket(
            {
                room: name,
                userId,
                access: access as "read-write" | "read-only",
            },
            { secret },
        );
        return Uint8Array.from([100, ...Buffer.from(token)]);
    };

    beforeEach(() => {
        room = `ws:doc-${++roomCount}`;
    });

    it("closes the socket when it ends, and stops what it receives", () => {
        const ben = join("ben");
        jest.advanceTimersByTime(LIFETIME - 1);
        expect(ben.readyState).toBe(1);
        jest.advanceTimersByTime(1);
        expect(ben.closedWith).toBe(4401);

        ben.send.mockClear();
        join("ada").receive(edit("later"));
        expect(ben.send).not.toHaveBeenCalled();
    });

    it("ignores everything after the end from a peer that will not close", () => {
        const stubborn = new FakeSocket();
        stubborn.close = () => {};
        join("ben", false, stubborn);
        jest.advanceTimersByTime(LIFETIME);
        stubborn.receive(renewal("ben"));
        stubborn.receive(edit("too late"));
        expect(look().text).toBe("");
    });

    it("lasts as long as it is renewed", () => {
        const ben = join("ben");
        for (let i = 0; i < 20; i++) {
            jest.advanceTimersByTime(LIFETIME * 0.6);
            ben.receive(renewal("ben"));
        }
        ben.receive(edit("still here"));
        expect(ben.readyState).toBe(1);
        expect(look().text).toBe("still here");
        jest.advanceTimersByTime(LIFETIME);
        expect(ben.closedWith).toBe(4401);
    });

    it("applies a demotion at once and refuses the older ticket after it", () => {
        const ben = join("ben");
        const old = renewal("ben");
        jest.advanceTimersByTime(60_000);
        ben.receive(renewal("ben", { access: "read-only" }));
        ben.receive(old);
        ben.receive(edit("no"));
        expect(look().text).toBe("");

        ben.send.mockClear();
        join("ada").receive(edit("yes"));
        expect(ben.send).toHaveBeenCalled();
    });

    it("is not extended by another user's, another room's or a forged ticket", () => {
        const ben = join("ben");
        jest.advanceTimersByTime(60_000);
        ben.receive(renewal("ada"));
        ben.receive(renewal("ben", { name: "ws:other" }));
        ben.receive(renewal("ben", { secret: "guess" }));
        ben.receive(Uint8Array.from([100]));
        jest.advanceTimersByTime(LIFETIME - 60_000);
        expect(ben.closedWith).toBe(4401);
    });

    it("leaves no timer behind when the socket closes first", () => {
        const ben = join("ben");
        ben.close();
        jest.advanceTimersByTime(LIFETIME);
        expect(ben.closedWith).toBeUndefined();
    });
});

describe("an empty room", () => {
    const IDLE = 600_000;
    const isKept = () =>
        getCollabMetrics().rooms.some(({ roomName }) => roomName === room);
    const update = (doc: Y.Doc) => frame([0, 2], Y.encodeStateAsUpdate(doc));

    beforeEach(() => {
        room = `ws:idle-${++roomCount}`;
    });

    it("is freed after the idle time, with the text in it until then", () => {
        const doc = new Y.Doc();
        doc.getText("default").insert(0, "unsaved");
        const ada = join("ada");
        ada.receive(update(doc));
        ada.close();

        jest.advanceTimersByTime(IDLE - 1);
        expect(look().text).toBe("unsaved");
        // That visit started the wait again.
        jest.advanceTimersByTime(IDLE - 1);
        expect(isKept()).toBe(true);
        jest.advanceTimersByTime(1);
        expect(isKept()).toBe(false);
    });

    it("stays while someone is in it, however long ago the others left", () => {
        const doc = new Y.Doc();
        const ada = join("ada");
        ada.close();
        jest.advanceTimersByTime(IDLE - 1);
        const ben = join("ben");
        jest.advanceTimersByTime(1);
        doc.getText("default").insert(0, "here");
        ben.receive(update(doc));
        expect(look().text).toBe("here");
    });

    it("is filled again without duplicates by those who come back", () => {
        const doc = new Y.Doc();
        doc.getText("default").insert(0, "stored");
        const copy = new Y.Doc();
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
        const ada = join("ada");
        ada.receive(update(doc));
        ada.close();
        jest.advanceTimersByTime(IDLE);
        expect(isKept()).toBe(false);

        copy.getText("default").insert(6, " offline");
        join("ada").receive(update(doc));
        join("ben").receive(update(copy));
        expect(look().text).toBe("stored offline");
    });
});
