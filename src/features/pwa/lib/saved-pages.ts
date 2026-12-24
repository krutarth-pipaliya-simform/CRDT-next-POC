import { reportError } from "@/lib/report-error";

import { PAGES_CACHE_PREFIX } from "./constants";
import { askWorker, tellWorker } from "./worker-client";

async function deletePageCaches(): Promise<void> {
    if (!("caches" in window)) return;
    const names = await caches.keys();
    await Promise.all(
        names
            .filter((name) => name.startsWith(PAGES_CACHE_PREFIX))
            .map((name) => caches.delete(name)),
    );
}

/**
 * Deletes every page saved for offline use and ends this sign-in for the
 * worker, so a response still on its way is not saved afterwards. Call it
 * before the server signs out. Never throws: signing out must go on.
 *
 * `sessionId` is the sign-in the page was rendered for, which the worker may
 * not know as the current one.
 */
export async function forgetSavedPages(
    sessionId: string | null,
): Promise<void> {
    try {
        const done = await askWorker({ type: "SIGN_OUT", sessionId });
        if (!done) await deletePageCaches();
    } catch (error) {
        reportError("[pwa] could not clear saved pages", error);
    }
}

/** The server did not sign out after all: saving pages may go on. */
export async function resumeSavingPages(): Promise<void> {
    await askWorker({ type: "SIGN_OUT_FAILED" });
}

/** Nobody is signed in (a sign-in page is showing). */
export async function forgetSignedOutPages(): Promise<void> {
    await tellWorker({ type: "SIGNED_OUT" });
}

/** Access was refused: delete the pages of workspaces that are lost. */
export async function recheckSavedPages(): Promise<void> {
    await tellWorker({ type: "RECHECK_ACCESS" });
}

/** When the copy this page was loaded from was saved; null if it is live. */
export async function getSavedCopyTime(): Promise<number | null> {
    const reply = await askWorker({ type: "PAGE_SOURCE" });
    const answer = reply?.answer;
    if (
        typeof answer === "object" &&
        answer !== null &&
        "savedAt" in answer &&
        typeof answer.savedAt === "number"
    ) {
        return answer.savedAt;
    }
    return null;
}
