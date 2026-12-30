import type { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

/**
 * Makes everyone visible again as soon as a dropped connection is back.
 *
 * When a socket closes, both ends forget the awareness states behind it but
 * keep their clocks, and a state whose clock is not higher is ignored. So
 * neither side would see the other until the next heartbeat, up to 15 s later;
 * two devices of one person would both be editing meanwhile.
 *
 * Call it once, right after creating the provider.
 */
export function refreshAwarenessOnReconnect(provider: WebsocketProvider): void {
    const { awareness } = provider;
    provider.on("status", ({ status }) => {
        if (status === "disconnected") {
            // The server sends the states of everyone present on a reconnect
            for (const clientId of awareness.meta.keys()) {
                if (!awareness.states.has(clientId)) {
                    awareness.meta.delete(clientId);
                }
            }
        } else if (status === "connected") {
            const state = awareness.getLocalState();
            // Unchanged, but with a higher clock
            if (state) awareness.setLocalState(state);
        }
    });
}

/**
 * Leaves the room and stops every timer and listener of the provider and its
 * awareness. The document stays usable, for a last save or another provider.
 */
export function destroyProvider(provider: WebsocketProvider): void {
    provider.destroy();
    provider.awareness.destroy();
    // Another provider's awareness clock starts at 0 again, which peers would
    // ignore under the client id they already know.
    provider.doc.clientID = new Y.Doc().clientID;
}
