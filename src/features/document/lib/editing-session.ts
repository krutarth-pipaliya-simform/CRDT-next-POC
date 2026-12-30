/**
 * One open editor tab of the signed-in user, as its awareness state reports
 * it. Every tab of the same account publishes one.
 */
export interface EditingSession {
    clientId: number;
    sessionId: string;
    /** When the tab opened the document (ms). */
    joinedAt: number;
    /** Orders takeovers (`nextTakeoverTimestamp`); 0 if it never took over. */
    takeoverTimestamp: number;
}

export type EditingVerdict =
    | {
          editing: true;
          /** No other tab of this account has the document open. */
          alone: boolean;
      }
    | { editing: false; reason: "another_session" | "taken_over" };

/** The last moment a `Date` can hold; no clock reads later. */
const MAX_TIMESTAMP = 8.64e15;

/**
 * A takeover time no clock could have given counts as none. Otherwise no later
 * takeover could be higher, and that tab would keep the document for good.
 * Never compared with this device's clock: every tab must judge it alike.
 */
function takeoverOf({ takeoverTimestamp }: EditingSession): number {
    return Number.isInteger(takeoverTimestamp) &&
        takeoverTimestamp > 0 &&
        takeoverTimestamp < MAX_TIMESTAMP
        ? takeoverTimestamp
        : 0;
}

/**
 * The time to publish for a takeover pressed now: later than every takeover
 * this tab has heard of, though the device that made one may have a fast
 * clock. Two tabs that press at once can publish the same time; the tie-break
 * in `pickEditingSession` then gives every tab the same winner.
 */
export function nextTakeoverTimestamp(
    sessions: EditingSession[],
    now: number,
): number {
    return Math.max(now, ...sessions.map((s) => takeoverOf(s) + 1));
}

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
            takeoverOf(session) > takeoverOf(active) ||
            (takeoverOf(session) === takeoverOf(active) &&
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
            takeoverOf(active) > local.joinedAt
                ? "taken_over"
                : "another_session",
    };
}
