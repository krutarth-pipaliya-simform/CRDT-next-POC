import { useEffect, useRef } from "react";

import type { CollabTicket } from "@/lib/collab-rooms";

import {
    startTicketRenewal,
    type TicketedProvider,
    type TicketRenewalHandlers,
} from "../lib/ticket-renewal";
import type { CollabTarget } from "../schemas";

/**
 * Keeps `provider`'s ticket valid while the component is mounted (see
 * `startTicketRenewal`). A re-render can bring a newer ticket than the
 * provider holds (after a `revalidatePath`); renewal restarts from it, and
 * reconnects if an earlier refusal had disconnected the provider. A ticket
 * for someone else than the page was opened by ends access instead.
 *
 * `hasEnded` is the caller's record of that ("other_user"), however it was
 * found out: the provider then stays disconnected until a reload, even if the
 * first person logs in again and a refresh brings their new ticket.
 */
export function useCollabTicketRenewal(
    provider: TicketedProvider | null,
    ticket: CollabTicket | null,
    target: CollabTarget,
    handlers: TicketRenewalHandlers = {},
    hasEnded = false,
): void {
    const handlersRef = useRef(handlers);
    useEffect(() => {
        handlersRef.current = handlers;
    });

    const firstTicketRef = useRef(ticket);
    const lastTicketRef = useRef(ticket);
    const targetKey = JSON.stringify(target);

    useEffect(() => {
        if (!provider || !ticket) return;
        if (hasEnded) {
            provider.disconnect();
            return;
        }
        if (firstTicketRef.current?.userId !== ticket.userId) {
            provider.disconnect();
            handlersRef.current.onRefused?.("other_user");
            return;
        }
        const stop = startTicketRenewal(
            provider,
            ticket,
            JSON.parse(targetKey) as CollabTarget,
            {
                onTicket: (next) => handlersRef.current.onTicket?.(next),
                onRefused: (reason) => handlersRef.current.onRefused?.(reason),
            },
        );
        if (lastTicketRef.current !== ticket) {
            lastTicketRef.current = ticket;
            provider.connect();
            handlersRef.current.onTicket?.(ticket);
        }
        return stop;
    }, [provider, ticket, targetKey, hasEnded]);
}
