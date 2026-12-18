"use client";

import { useEffect, useState } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import { useCollabTicketRenewal } from "@/features/collab/hooks/use-collab-ticket-renewal";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import type { PresenceState, UserStatusValue } from "@/schemas/presence";

import {
    IDLE_AFTER_MS,
    resolvePresence,
    samePresence,
} from "../lib/resolve-presence";

/** How often a quiet tab re-checks whether it has gone idle. */
const IDLE_CHECK_MS = 30_000;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "focus"];

function resolveWebSocketUrl(): string {
    const configured = process.env.NEXT_PUBLIC_COLLAB_WS_URL;
    if (configured) return configured;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const hostname = window.location.hostname || "localhost";
    return `${protocol}//${hostname}:1234`;
}

export interface UseWorkspacePresenceOptions {
    workspaceId: string;
    userId: string;
    /** The caller's saved status, from the layout. */
    status: UserStatusValue;
    /** From `getCollabTicketAction({ kind: "presence" })`; null keeps it offline. */
    ticket: CollabTicket | null;
}

/**
 * Who is online in a workspace, and their status (FR-12), over the
 * workspace's presence room on the collaboration server. Each tab publishes
 * `{ userId, status, idle }` as awareness; the room holds no document.
 *
 * Until the room connects (or without a ticket) only the caller is online.
 */
export function useWorkspacePresence({
    workspaceId,
    userId,
    status,
    ticket,
}: UseWorkspacePresenceOptions): ReadonlyMap<string, UserStatusValue> {
    const [idle, setIdle] = useState(false);
    const [online, setOnline] = useState<ReadonlyMap<string, UserStatusValue>>(
        () => new Map([[userId, status]]),
    );

    const [provider] = useState<WebsocketProvider | null>(() => {
        if (typeof window === "undefined" || !ticket) return null;
        try {
            return new WebsocketProvider(
                resolveWebSocketUrl(),
                collabRooms.presence(workspaceId),
                new Y.Doc(),
                { connect: false, params: { token: ticket.token } },
            );
        } catch (error) {
            console.warn("[Presence] Failed to open the presence room:", error);
            return null;
        }
    });

    useCollabTicketRenewal(provider, ticket, {
        kind: "presence",
        workspaceId,
    });

    // Idle: no input in this tab for IDLE_AFTER_MS (a hidden tab gets none)
    useEffect(() => {
        let lastActive = Date.now();
        const markActive = () => {
            lastActive = Date.now();
            setIdle(false);
        };
        const check = () => setIdle(Date.now() - lastActive > IDLE_AFTER_MS);

        for (const name of ACTIVITY_EVENTS) {
            window.addEventListener(name, markActive, { passive: true });
        }
        const timer = setInterval(check, IDLE_CHECK_MS);
        return () => {
            for (const name of ACTIVITY_EVENTS) {
                window.removeEventListener(name, markActive);
            }
            clearInterval(timer);
        };
    }, []);

    // Publish this tab's state whenever it changes
    useEffect(() => {
        if (!provider) return;
        const state: PresenceState = { userId, status, idle };
        provider.awareness.setLocalStateField("presence", state);
    }, [provider, userId, status, idle]);

    // Connect, and follow everyone else's state
    useEffect(() => {
        if (!provider) return;
        const { awareness } = provider;

        const handleChange = () => {
            const next = resolvePresence(awareness.getStates().values());
            setOnline((prev) => (samePresence(prev, next) ? prev : next));
        };

        awareness.on("change", handleChange);
        provider.connect();

        return () => {
            awareness.off("change", handleChange);
            provider.disconnect();
        };
    }, [provider]);

    if (!provider) {
        // Offline: the caller is still here, as far as their own screen goes
        return new Map([
            [userId, idle && status === "AVAILABLE" ? "AWAY" : status],
        ]);
    }
    return online;
}
