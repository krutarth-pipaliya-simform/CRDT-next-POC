import { COLLAB_CLOSE_TICKET_EXPIRED } from "@/lib/collab-rooms";
import type { CollabTicket } from "@/lib/collab-rooms";
import { reportCallFailure } from "@/lib/report-error";

import {
    getCollabTicketAction,
    type TicketRefusal,
} from "../actions/get-collab-ticket";
import type { CollabTarget } from "../schemas";

/**
 * Renew when this much of the lifetime has passed: two minutes before a
 * five-minute ticket ends. Browsers may run a background tab's timers up to a
 * minute late.
 */
export const RENEW_AFTER = 0.6;
/** Wait after a request that failed on the way. */
export const RETRY_MS = 10_000;
/** Wait before asking whether someone who signed out is back. */
export const SIGNED_OUT_RETRY_MS = 60_000;
/** Longest wait between renewals prompted by a refused connection. */
const MAX_RECONNECT_GAP_MS = 60_000;

/**
 * First byte of a renewal message; the token follows as ASCII. Read by
 * `readTicketMessage` in `server/src/services/collab-auth.ts`.
 */
const MESSAGE_TICKET = 100;

/**
 * What ends access: a refusal ("unavailable" is only retried), or a ticket
 * for "other_user", who logged in on this browser after the page was opened.
 */
export type AccessEnd = Exclude<TicketRefusal, "unavailable"> | "other_user";

type ProviderListener = (event: unknown) => void;

/** The part of a `WebsocketProvider` renewal touches. */
export interface TicketedProvider {
    /** Read on every (re)connect. */
    params: Record<string, string>;
    ws: { send(data: Uint8Array<ArrayBuffer>): void } | null;
    wsconnected: boolean;
    connect(): void;
    disconnect(): void;
    on(name: "status" | "connection-close", listener: ProviderListener): void;
    off(name: "status" | "connection-close", listener: ProviderListener): void;
}

export interface TicketRenewalHandlers {
    /** A new ticket arrived; `readOnly` follows the user's current role. */
    onTicket?: (ticket: CollabTicket) => void;
    /** Access ended and the provider is disconnected. */
    onRefused?: (reason: AccessEnd) => void;
}

/**
 * Keeps a provider's ticket valid. The collaboration server closes a socket
 * whose ticket has run out, so an open one gets each new ticket as a message;
 * the provider also reconnects after every drop with whatever `params` holds.
 *
 * - A request that fails on the way says nothing about access: it is retried,
 *   and again as soon as the browser is back online.
 * - A refusal disconnects and is reported. After signing out it keeps asking,
 *   and reconnects once the user is back; the other refusals are final.
 * - A ticket for someone else is never used: what this page still has to send
 *   would go out under their name. It ends access for good.
 * - A connection that is refused or closed for its ticket asks for a new one
 *   (the computer slept, or the page came from the browser's cache). A dead
 *   server looks the same, so these requests back off.
 *
 * Returns the function that stops it.
 */
export function startTicketRenewal(
    provider: TicketedProvider,
    initialTicket: CollabTicket,
    target: CollabTarget,
    { onTicket, onRefused }: TicketRenewalHandlers = {},
): () => void {
    let stopped = false;
    let inFlight = false;
    /** Signed out: disconnected until a ticket is granted again. */
    let suspended = false;
    /** The last request failed or was refused; worth asking early. */
    let retrying = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRequestAt = -Infinity;
    let reconnectGap = RETRY_MS;

    const sendTicket = () => {
        if (!provider.wsconnected || !provider.ws) return;
        const token = Array.from(provider.params.token, (char) =>
            char.charCodeAt(0),
        );
        provider.ws.send(new Uint8Array([MESSAGE_TICKET, ...token]));
    };

    const schedule = (delay: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => void renew(), delay);
    };

    const applyTicket = (ticket: CollabTicket) => {
        if (provider.params.token !== ticket.token) {
            provider.params = { ...provider.params, token: ticket.token };
            sendTicket();
        }
        schedule(ticket.lifetimeMs * RENEW_AFTER);
    };

    const renew = async () => {
        if (stopped || inFlight) return;
        inFlight = true;
        lastRequestAt = performance.now();
        const result = await getCollabTicketAction(target).catch(
            (error: unknown) => {
                reportCallFailure("[collab] ticket call failed", error);
                return null;
            },
        );
        inFlight = false;
        if (stopped) return;

        if (result?.success && result.data.userId !== initialTicket.userId) {
            endAccess("other_user");
            return;
        }
        if (result?.success) {
            retrying = false;
            applyTicket(result.data);
            if (suspended) {
                suspended = false;
                provider.connect();
            }
            onTicket?.(result.data);
            return;
        }

        retrying = true;
        if (!result || result.reason === "unavailable") {
            schedule(RETRY_MS);
            return;
        }

        endAccess(result.reason);
    };

    const endAccess = (reason: AccessEnd) => {
        if (reason === "signed_out") {
            schedule(SIGNED_OUT_RETRY_MS);
            if (suspended) return;
        } else stop();
        if (!suspended) provider.disconnect();
        suspended = true;
        onRefused?.(reason);
    };

    const handleStatus: ProviderListener = (event) => {
        if ((event as { status: string }).status !== "connected") return;
        reconnectGap = RETRY_MS;
        // It may have been opened with the ticket before this one.
        sendTicket();
    };

    const handleClose: ProviderListener = (event) => {
        // null: closed from this side
        if (!event || suspended) return;
        const { code } = event as { code?: number };
        const wasOpen = provider.wsconnected;
        if (wasOpen && code !== COLLAB_CLOSE_TICKET_EXPIRED) return;
        // Too soon: the provider keeps reconnecting, so this comes again.
        if (performance.now() - lastRequestAt < reconnectGap) return;
        reconnectGap = Math.min(reconnectGap * 2, MAX_RECONNECT_GAP_MS);
        void renew();
    };

    const retryNow = () => {
        if (retrying) void renew();
    };
    const handleVisible = () => {
        if (document.visibilityState === "visible") retryNow();
    };

    function stop() {
        stopped = true;
        clearTimeout(timer);
        provider.off("status", handleStatus);
        provider.off("connection-close", handleClose);
        window.removeEventListener("online", retryNow);
        document.removeEventListener("visibilitychange", handleVisible);
    }

    provider.on("status", handleStatus);
    provider.on("connection-close", handleClose);
    window.addEventListener("online", retryNow);
    document.addEventListener("visibilitychange", handleVisible);
    applyTicket(initialTicket);

    return stop;
}
