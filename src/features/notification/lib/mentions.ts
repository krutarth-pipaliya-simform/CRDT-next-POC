export interface MentionCandidate {
    userId: string;
    name: string | null;
    email: string | null;
}

/**
 * Matches an `@` immediately followed by a name-like run. Allows internal single
 * spaces so multi-word display names ("@Ada Lovelace") resolve, and stops at
 * punctuation so "@ada," and "@ada." still match the bare handle.
 */
const MENTION_PATTERN = /@([\p{L}\p{N}._-]+(?:[ ][\p{L}\p{N}._-]+)?)/gu;

function normalize(value: string): string {
    return value.trim().toLowerCase();
}

/**
 * "ada." -> "ada": a full stop after a handle ends the sentence, not the name.
 * Underscores and hyphens are part of a handle, so "@bob_" is not "@bob".
 */
function stripTrailingPunctuation(value: string): string {
    return value.replace(/\.+$/, "");
}

function handleFromEmail(email: string): string {
    return normalize(email.split("@")[0] ?? "");
}

/**
 * Resolves `@mentions` inside a chat message body against the workspace roster.
 *
 * A candidate matches when the captured text equals their display name, the local
 * part of their email, or — for multi-word names — the first word of their name.
 * Exact handles (names and email local parts) always beat first-name aliases,
 * so "@bob" reaches the member named "Bob" even when "Bob Smith" is listed
 * first. A first name shared by two people is ambiguous and notifies neither.
 * Returns de-duplicated user IDs.
 */
export function resolveMentionedUserIds(
    body: string,
    candidates: MentionCandidate[],
): string[] {
    if (!body.includes("@") || candidates.length === 0) {
        return [];
    }

    // Exact handles: the first candidate to claim one keeps it.
    const exact = new Map<string, string>();
    // First-name aliases: every user who has the alias, to spot ambiguity.
    const aliases = new Map<string, Set<string>>();

    for (const candidate of candidates) {
        const registerExact = (handle: string) => {
            if (handle.length > 0 && !exact.has(handle)) {
                exact.set(handle, candidate.userId);
            }
        };

        if (candidate.name) {
            const name = normalize(candidate.name);
            registerExact(name);
            const [first, ...rest] = name.split(/\s+/);
            if (first && rest.length > 0) {
                const holders = aliases.get(first) ?? new Set<string>();
                holders.add(candidate.userId);
                aliases.set(first, holders);
            }
        }
        if (candidate.email) {
            registerExact(handleFromEmail(candidate.email));
        }
    }

    const byAlias = (handle: string): string | undefined => {
        const holders = aliases.get(handle);
        return holders?.size === 1 ? [...holders][0] : undefined;
    };

    const mentioned = new Set<string>();

    for (const match of body.matchAll(MENTION_PATTERN)) {
        const captured = stripTrailingPunctuation(normalize(match[1] ?? ""));
        if (captured.length === 0) continue;

        // Prefer the longest interpretation ("@Ada Lovelace"), then fall back to "@Ada"
        const firstWord = stripTrailingPunctuation(
            captured.split(" ")[0] ?? "",
        );
        const userId =
            exact.get(captured) ?? exact.get(firstWord) ?? byAlias(firstWord);

        if (userId) {
            mentioned.add(userId);
        }
    }

    return Array.from(mentioned);
}
