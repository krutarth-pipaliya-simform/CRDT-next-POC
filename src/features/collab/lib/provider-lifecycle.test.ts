/**
 * @jest-environment jsdom
 */
import {
    applyAwarenessUpdate,
    encodeAwarenessUpdate,
    removeAwarenessStates,
    Awareness,
} from "y-protocols/awareness";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import {
    destroyProvider,
    refreshAwarenessOnReconnect,
} from "./provider-lifecycle";

let provider: WebsocketProvider;
let server: Awareness;

/** `from`'s own state, or null once it left, as `to` receives it. */
const tell = (from: Awareness, to: Awareness) =>
    applyAwarenessUpdate(
        to,
        encodeAwarenessUpdate(from, [from.clientID]),
        "socket",
    );

beforeEach(() => {
    jest.useFakeTimers();
    provider = new WebsocketProvider("ws://localhost:1", "room", new Y.Doc(), {
        connect: false,
    });
    provider.awareness.setLocalStateField("user", { id: "u1" });
    server = new Awareness(new Y.Doc());
    server.setLocalStateField("user", { id: "u2" });
});
afterEach(() => {
    server.destroy();
    destroyProvider(provider);
    jest.useRealTimers();
});

it("shows both sides to each other at once after a drop", () => {
    refreshAwarenessOnReconnect(provider);
    const { awareness } = provider;
    tell(awareness, server);
    tell(server, awareness);

    // Each end forgets the other's state, as y-websocket does on a close
    removeAwarenessStates(server, [awareness.clientID], "closed");
    removeAwarenessStates(awareness, [server.clientID], provider);
    provider.emit("status", [{ status: "disconnected" }]);
    provider.emit("status", [{ status: "connected" }]);

    tell(awareness, server);
    tell(server, awareness);
    expect(server.getStates().get(awareness.clientID)).toEqual({
        user: { id: "u1" },
    });
    expect(awareness.getStates().get(server.clientID)).toEqual({
        user: { id: "u2" },
    });
});

it("stops the timers, keeps the document, and lets a next provider be seen", () => {
    const { doc, awareness } = provider;
    doc.getText("t").insert(0, "kept");
    awareness.setLocalStateField("cursor", 1);
    tell(awareness, server);
    const timers = jest.getTimerCount();
    destroyProvider(provider);
    expect(jest.getTimerCount()).toBe(timers - 2);
    expect(doc.getText("t").toString()).toBe("kept");

    provider = new WebsocketProvider("ws://localhost:1", "room", doc, {
        connect: false,
    });
    provider.awareness.setLocalStateField("user", { id: "u1" });
    tell(provider.awareness, server);
    expect(server.getStates().get(doc.clientID)).toEqual({
        user: { id: "u1" },
    });
});
