import type { PaddockPerson } from "@/components/paddock/paddock-presence";
import {
    USER_STATUS_LABELS,
    presenceStateSchema,
    type PresenceState,
    type UserStatusValue,
} from "@/schemas/presence";

/** No pointer, key or focus in a tab for this long and it counts as idle. */
export const IDLE_AFTER_MS = 5 * 60 * 1000;

/** What the roster shows: a status while connected, otherwise offline. */
export type ShownStatus = UserStatusValue | "OFFLINE";

export const SHOWN_STATUS_LABELS: Record<ShownStatus, string> = {
    ...USER_STATUS_LABELS,
    OFFLINE: "Offline",
};

/** Most present first: the order the roster sorts by. */
const RANK: Record<ShownStatus, number> = {
    AVAILABLE: 0,
    BUSY: 1,
    DO_NOT_DISTURB: 2,
    AWAY: 3,
    OFFLINE: 4,
};

/** An Available person whose tab has gone quiet reads as Away. */
export function effectiveStatus(state: PresenceState): UserStatusValue {
    return state.status === "AVAILABLE" && state.idle ? "AWAY" : state.status;
}

/**
 * Every connected user's status from the room's awareness states. Entries
 * that do not parse are dropped; a user with several tabs open gets the most
 * present of them (one active tab is enough to be Available).
 */
export function resolvePresence(
    states: Iterable<unknown>,
): Map<string, UserStatusValue> {
    const online = new Map<string, UserStatusValue>();
    for (const raw of states) {
        const parsed = presenceStateSchema.safeParse(
            (raw as { presence?: unknown } | null)?.presence,
        );
        if (!parsed.success) continue;
        const status = effectiveStatus(parsed.data);
        const current = online.get(parsed.data.userId);
        if (current === undefined || RANK[status] < RANK[current]) {
            online.set(parsed.data.userId, status);
        }
    }
    return online;
}

export interface RosterEntry extends PaddockPerson {
    status: ShownStatus;
}

/**
 * The workspace's people with what the room says about them: online first,
 * most present first, then by name. Only members are listed, so a peer
 * cannot add a stranger by writing a made-up id into awareness.
 */
export function presenceRoster(
    members: PaddockPerson[],
    online: ReadonlyMap<string, UserStatusValue>,
): RosterEntry[] {
    return members
        .map((member) => ({
            ...member,
            status: online.get(member.id) ?? ("OFFLINE" as const),
        }))
        .sort(
            (a, b) =>
                RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name),
        );
}

/** One sentence for screen readers and the tooltip. */
export function describeRoster(roster: RosterEntry[]): string {
    const online = roster.filter((entry) => entry.status !== "OFFLINE");
    const offline = roster.length - online.length;
    const names = online.map(
        (entry) => `${entry.name} (${SHOWN_STATUS_LABELS[entry.status]})`,
    );
    const head =
        online.length === 0 ? "Nobody online" : `Online: ${names.join(", ")}`;
    return offline > 0 ? `${head}. ${offline} offline.` : `${head}.`;
}

/** True when the two maps say the same thing, so a re-render can be skipped. */
export function samePresence(
    a: ReadonlyMap<string, UserStatusValue>,
    b: ReadonlyMap<string, UserStatusValue>,
): boolean {
    if (a.size !== b.size) return false;
    for (const [userId, status] of a) {
        if (b.get(userId) !== status) return false;
    }
    return true;
}
