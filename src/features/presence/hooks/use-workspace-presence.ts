"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import {
    useCollabTicketRenewal,
    type TicketedProvider,
} from "@/features/collab/hooks/use-collab-ticket-renewal";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import type { PresenceState, UserStatusValue } from "@/schemas/presence";

import {
    IDLE_AFTER_MS,
    effectiveStatus,
    newerOwnStatusAt,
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

/**
 * The provider reads `params` whenever it (re)connects; point it at the
 * holder that ticket renewal keeps current, so the provider itself can live
 * and die inside one effect.
 */
function followTicket(provider: WebsocketProvider, holder: TicketedProvider) {
    Object.defineProperty(provider, "params", {
        get: () => holder.params,
        configurable: true,
    });
}

export interface UseWorkspacePresenceOptions {
    workspaceId: string;
    userId: string;
    /** The caller's saved status and when it was chosen, from the layout. */
    status: UserStatusValue;
    statusAt: number;
    /** From `getCollabTicketAction({ kind: "presence" })`; null keeps it offline. */
    ticket: CollabTicket | null;
}

/**
 * Who is online in a workspace, and their status (FR-12), over the
 * workspace's presence room on the collaboration server. Each tab publishes
 * `{ userId, status, statusAt, idle }` as awareness; the room holds no
 * document. A tab that sees its own user publish a newer status (chosen in
 * another tab) refreshes, so its header and Do-not-disturb follow.
 *
 * Until the room connects (or without a ticket) only the caller is online.
 */
export function useWorkspacePresence({
    workspaceId,
    userId,
    status,
    statusAt,
    ticket,
}: UseWorkspacePresenceOptions): ReadonlyMap<string, UserStatusValue> {
    const router = useRouter();
    const [idle, setIdle] = useState(false);
    const [online, setOnline] = useState<ReadonlyMap<string, UserStatusValue>>(
        () => new Map([[userId, status]]),
    );
    const [ticketHolder] = useState<TicketedProvider>(() => ({
        params: ticket
            ? { token: ticket.token }
            : ({} as Record<string, string>),
    }));
    const hasTicket = ticket !== null;
    const providerRef = useRef<WebsocketProvider | null>(null);
    const localRef = useRef<PresenceState>({ userId, status, statusAt, idle });
    const refreshedForRef = useRef(statusAt);

    useCollabTicketRenewal(hasTicket ? ticketHolder : null, ticket, {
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

    // Publish this tab's state whenever it changes (the provider effect
    // below publishes it once more when it connects)
    useEffect(() => {
        const state: PresenceState = { userId, status, statusAt, idle };
        localRef.current = state;
        providerRef.current?.awareness.setLocalStateField("presence", state);
    }, [userId, status, statusAt, idle]);

    // The room: created, followed and destroyed here, once per workspace
    useEffect(() => {
        if (!hasTicket) return;

        const doc = new Y.Doc();
        let provider: WebsocketProvider;
        try {
            provider = new WebsocketProvider(
                resolveWebSocketUrl(),
                collabRooms.presence(workspaceId),
                doc,
                { connect: false, params: ticketHolder.params },
            );
        } catch (error) {
            console.warn("[Presence] Failed to open the presence room:", error);
            doc.destroy();
            return;
        }
        followTicket(provider, ticketHolder);
        providerRef.current = provider;

        const { awareness } = provider;
        const handleChange = () => {
            const states = Array.from(awareness.getStates().values());
            const next = resolvePresence(states);
            setOnline((prev) => (samePresence(prev, next) ? prev : next));

            const newer = newerOwnStatusAt(
                states,
                localRef.current.userId,
                Math.max(localRef.current.statusAt, refreshedForRef.current),
            );
            if (newer !== null) {
                refreshedForRef.current = newer;
                router.refresh();
            }
        };

        awareness.setLocalStateField("presence", localRef.current);
        awareness.on("change", handleChange);
        provider.connect();

        return () => {
            awareness.off("change", handleChange);
            providerRef.current = null;
            provider.destroy();
            doc.destroy();
        };
    }, [hasTicket, workspaceId, ticketHolder, router]);

    if (!hasTicket) {
        // Offline: the caller is still here, as far as their own screen goes
        return new Map([
            [userId, effectiveStatus({ userId, status, statusAt, idle })],
        ]);
    }
    return online;
}
