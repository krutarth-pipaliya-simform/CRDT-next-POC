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

import { joinRoom } from "../../../server/src/services/ws-service";

jest.mock("../../../server/src/config/env", () => ({
    envConfig: { collabSecret: "test-secret" },
}));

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
    close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.emit("close");
    }
    receive(message: Uint8Array) {
        this.emit("message", message);
    }
}

function join(userId: string, readOnly = false): FakeSocket {
    const socket = new FakeSocket();
    joinRoom(
        // `ws` sockets cannot be built without a connection.
        socket as unknown as Parameters<typeof joinRoom>[0],
        {} as IncomingMessage,
        room,
        { userId, readOnly },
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

it("takes edits, a rename included, from members but not from guests", () => {
    room = `ws:doc-${++roomCount}`;
    const edit = (text: string) => {
        const doc = new Y.Doc();
        doc.getText("default").insert(0, text);
        return frame([0, 2], Y.encodeStateAsUpdate(doc));
    };
    join("ben").receive(edit("member"));
    join("guest", true).receive(edit("guest"));
    expect(look().text).toBe("member");
});
