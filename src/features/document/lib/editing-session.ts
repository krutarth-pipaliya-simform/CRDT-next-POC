/**
 * One open editor tab of the signed-in user, as its awareness state reports
 * it. Every tab of the same account publishes one.
 */
export interface EditingSession {
    clientId: number;
    sessionId: string;
    /** When the tab opened the document (ms). */
    joinedAt: number;
    /** When the tab last pressed "Take over editing" (ms); 0 if never. */
    takeoverTimestamp: number;
}

export type EditingVerdict =
    | {
          editing: true;
          /** No other tab of this account has the document open. */
          alone: boolean;
      }
    | { editing: false; reason: "another_session" | "taken_over" };

/**
 * Of the user's open tabs, the one that may edit: the latest explicit
 * takeover wins; with no takeover, the tab that opened the document first;
 * the lowest awareness client id breaks a tie.
 */
export function pickEditingSession(
    sessions: EditingSession[],
): EditingSession | undefined {
    let active: EditingSession | undefined;
    for (const session of sessions) {
        if (
            !active ||
            session.takeoverTimestamp > active.takeoverTimestamp ||
            (session.takeoverTimestamp === active.takeoverTimestamp &&
                (session.joinedAt < active.joinedAt ||
                    (session.joinedAt === active.joinedAt &&
                        session.clientId < active.clientId)))
        ) {
            active = session;
        }
    }
    return active;
}

/**
 * Whether this tab may edit, and if not, why. "Taken over" means another tab
 * explicitly took over after this one opened; a tab that opens while another
 * is already editing is simply the second tab ("another_session").
 */
export function resolveEditingSession(
    sessions: EditingSession[],
    local: Pick<EditingSession, "clientId" | "sessionId" | "joinedAt">,
): EditingVerdict {
    if (sessions.length <= 1) return { editing: true, alone: true };

    const active = pickEditingSession(sessions);
    if (
        !active ||
        active.clientId === local.clientId ||
        active.sessionId === local.sessionId
    ) {
        return { editing: true, alone: false };
    }

    return {
        editing: false,
        reason:
            active.takeoverTimestamp > local.joinedAt
                ? "taken_over"
                : "another_session",
    };
}
