import { useEffect } from "react";

import type { CollabTicket } from "@/lib/collab-rooms";

import { getCollabTicketAction } from "../actions/get-collab-ticket";
import type { CollabTarget } from "../schemas";

/** Ask for a new ticket this long before the current one expires. */
export const COLLAB_TICKET_RENEW_MARGIN_MS = 5 * 60 * 1000;
/** Wait this long before asking again after the request itself failed. */
export const COLLAB_TICKET_RETRY_MS = 30 * 1000;

/** The part of a `WebsocketProvider` this hook touches. */
export interface TicketedProvider {
    params: Record<string, string>;
}

/** The provider reads `params` on every (re)connect. */
function applyTicket(provider: TicketedProvider, token: string): void {
    provider.params = { ...provider.params, token };
}

/**
 * Keeps `provider.params.token` valid. The collaboration server checks the
 * ticket only when a socket connects, but the provider reconnects after every
 * drop with whatever params it holds, so they must never hold an expired one.
 *
 * Renews shortly before expiry. If the app refuses (the user lost access),
 * it stops: the open connection lives on, and the next reconnect is refused.
 */
export function useCollabTicketRenewal(
    provider: TicketedProvider | null,
    initialTicket: CollabTicket | null,
    target: CollabTarget,
): void {
    const targetKey = JSON.stringify(target);

    useEffect(() => {
        if (!provider || !initialTicket) return;

        // A re-render can bring a newer ticket than the provider holds (the
        // page re-renders after a revalidatePath); use it, so the token in
        // params is never older than the one renewal is timed from.
        applyTicket(provider, initialTicket.token);

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const renew = async () => {
            try {
                const result = await getCollabTicketAction(
                    JSON.parse(targetKey) as CollabTarget,
                );
                if (cancelled || !result.success) return;
                applyTicket(provider, result.data.token);
                schedule(result.data.expiresAt);
            } catch {
                if (!cancelled)
                    timer = setTimeout(renew, COLLAB_TICKET_RETRY_MS);
            }
        };

        const schedule = (expiresAt: number) => {
            timer = setTimeout(
                renew,
                Math.max(
                    expiresAt - COLLAB_TICKET_RENEW_MARGIN_MS - Date.now(),
                    0,
                ),
            );
        };

        schedule(initialTicket.expiresAt);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [provider, initialTicket, targetKey]);
}
