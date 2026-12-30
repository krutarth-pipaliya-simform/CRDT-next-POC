import type { ChatMessage } from "../types";

type StoredEntry = Pick<ChatMessage, "id" | "createdAt">;

const time = (message: StoredEntry) => new Date(message.createdAt).getTime();

export function sortByCreatedAt(messages: ChatMessage[]): ChatMessage[] {
    return [...messages].sort(
        (a, b) => time(a) - time(b) || a.id.localeCompare(b.id),
    );
}

/** The row of a message that has not been confirmed yet. */
export const localMessageId = (messageId: string) => `local-${messageId}`;

/**
 * Which of `known`, all stored before `stored` was read, are no longer in the
 * database. A list cut off at its limit says nothing about older messages.
 */
export function deletedMessageIds(
    known: StoredEntry[],
    stored: StoredEntry[],
    isCutOff: boolean,
): string[] {
    const storedIds = new Set(stored.map(({ id }) => id));
    const from = isCutOff ? Math.min(...stored.map(time)) : -Infinity;
    return known
        .filter((entry) => !storedIds.has(entry.id) && time(entry) > from)
        .map(({ id }) => id);
}

/**
 * `messages` brought in line with the database: `stored` added or updated,
 * `deleted` taken out. A message still being sent, or that failed, keeps its
 * local row until its own delivery settles. Returns `messages` itself when
 * nothing changed.
 */
export function mergeStoredMessages(
    messages: ChatMessage[],
    stored: ChatMessage[],
    deleted: ReadonlySet<string>,
): ChatMessage[] {
    const byId = new Map(
        messages
            .filter(({ id }) => !deleted.has(id))
            .map((message) => [message.id, message]),
    );
    let changed = byId.size !== messages.length;

    for (const message of stored) {
        if (deleted.has(message.id)) continue;
        if (byId.has(localMessageId(message.id))) continue;
        const shown = byId.get(message.id);
        if (shown && JSON.stringify(shown) === JSON.stringify(message)) {
            continue;
        }
        byId.set(message.id, message);
        changed = true;
    }
    return changed ? sortByCreatedAt(Array.from(byId.values())) : messages;
}
