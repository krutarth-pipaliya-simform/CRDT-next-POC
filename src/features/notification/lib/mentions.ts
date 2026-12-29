export interface MentionCandidate {
    userId: string;
    name: string | null;
    email: string | null;
}

/**
 * Matches an `@` immediately followed by a name-like run of up to four words,
 * so multi-word display names ("@Ada Lovelace", "@Mary Ann Smith") resolve.
 * It stops at other punctuation, so "@ada," still matches the bare handle.
 * Trailing words that are just the sentence are dropped when resolving.
 */
const MENTION_PATTERN = /@([\p{L}\p{N}._-]+(?:[ ][\p{L}\p{N}._-]+){0,3})/gu;

function normalize(value: string): string {
    return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * "ada." -> "ada": full stops after a handle end the sentence, not the name.
 * Underscores and hyphens are part of a handle, so "@bob_" is not "@bob".
 * Applied to registered handles too, so "Sammy Jr." is reachable as typed.
 * A loop, because `/\.+$/` takes quadratic time on a long run of dots.
 */
function stripTrailingDots(value: string): string {
    let end = value.length;
    while (value[end - 1] === ".") end -= 1;
    return value.slice(0, end);
}

function handleFromEmail(email: string): string {
    return normalize(email.split("@")[0] ?? "");
}

type HandleIndex = Map<string, Set<string>>;

function register(index: HandleIndex, handle: string, userId: string) {
    if (handle.length === 0) return;
    const holders = index.get(handle) ?? new Set<string>();
    holders.add(userId);
    index.set(handle, holders);
}

/** The one user holding a handle, `null` if several do, `undefined` if none. */
function lookup(index: HandleIndex, handle: string): string | null | undefined {
    const holders = index.get(handle);
    if (!holders) return undefined;
    return holders.size === 1 ? [...holders][0] : null;
}

/**
 * Resolves `@mentions` inside a chat message body against the workspace roster.
 *
 * A candidate matches when the mention equals their display name, the local
 * part of their email, or — for multi-word names — the first word of their
 * name. Exact handles (names and email local parts) always beat first-name
 * aliases, and the longest exact name wins ("@Ada Lovelace" over "@Ada").
 * A handle that two people share, exact or alias, is ambiguous and notifies
 * neither: a wrong-person notification is worse than none. Leave the author
 * out of `candidates`, or their own name makes others' ambiguous.
 * Returns de-duplicated user IDs.
 */
export function resolveMentionedUserIds(
    body: string,
    candidates: MentionCandidate[],
): string[] {
    if (!body.includes("@") || candidates.length === 0) {
        return [];
    }

    const exact: HandleIndex = new Map();
    const aliases: HandleIndex = new Map();

    for (const candidate of candidates) {
        if (candidate.name) {
            const name = stripTrailingDots(normalize(candidate.name));
            register(exact, name, candidate.userId);
            const [first, ...rest] = name.split(" ");
            if (first && rest.length > 0) {
                register(aliases, stripTrailingDots(first), candidate.userId);
            }
        }
        if (candidate.email) {
            register(
                exact,
                stripTrailingDots(handleFromEmail(candidate.email)),
                candidate.userId,
            );
        }
    }

    const mentioned = new Set<string>();

    for (const match of body.matchAll(MENTION_PATTERN)) {
        const words = normalize(match[1] ?? "").split(" ");

        // Longest exact name first ("@Mary Ann Smith said" -> "mary ann
        // smith"); an ambiguous exact handle stops the search.
        let userId: string | null | undefined;
        for (let n = words.length; n >= 1 && userId === undefined; n -= 1) {
            const handle = stripTrailingDots(words.slice(0, n).join(" "));
            if (handle.length > 0) userId = lookup(exact, handle);
        }
        if (userId === undefined) {
            userId = lookup(aliases, stripTrailingDots(words[0] ?? ""));
        }

        if (userId) {
            mentioned.add(userId);
        }
    }

    return Array.from(mentioned);
}
