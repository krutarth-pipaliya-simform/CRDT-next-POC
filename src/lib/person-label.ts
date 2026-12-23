/** What a person is called when they have not given a name. */
export const UNNAMED_PERSON = "Unnamed member";

/**
 * The name to show for someone, computed on the server. Never falls back to
 * their email address: this label reaches everyone who can open a page, and
 * anyone signed in can open a public workspace. The end of the id keeps two
 * unnamed people in one list apart.
 */
export function personLabel(person: {
    id: string;
    name?: string | null | undefined;
}): string {
    return person.name?.trim() || `${UNNAMED_PERSON} ${person.id.slice(-4)}`;
}
