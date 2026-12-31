import { useState } from "react";

/**
 * The user a live page was opened as, with their latest name and photo.
 * A refresh renders an open page for whoever is logged in by then; what was
 * typed on it still belongs to the first user, so it must not be announced,
 * synced or saved as the new one.
 */
export function usePageUser<User extends { id: string }>(user: User): User {
    const [opener] = useState(user);
    return user.id === opener.id ? user : opener;
}
