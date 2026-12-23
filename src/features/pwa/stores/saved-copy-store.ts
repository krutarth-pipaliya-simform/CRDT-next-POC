import { createStore } from "zustand/vanilla";

export interface SavedCopyState {
    /** The page that was loaded from a saved copy, until it is live again. */
    copy: { pathname: string; savedAt: number } | null;
}

/** About this browser tab only, so a plain module store. */
export const savedCopyStore = createStore<SavedCopyState>()(() => ({
    copy: null,
}));

/** True while what is on screen came from a saved copy. */
export function isShowingSavedCopy(pathname: string): boolean {
    return savedCopyStore.getState().copy?.pathname === pathname;
}
