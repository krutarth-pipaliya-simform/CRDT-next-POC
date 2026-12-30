"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IndexeddbPersistence } from "y-indexeddb";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import { useCollabTicketRenewal } from "@/features/collab/hooks/use-collab-ticket-renewal";
import { useRetrier } from "@/hooks/use-retrier";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import { isOutdatedPageError } from "@/lib/network-error";
import { getUserColor } from "@/lib/presence";
import { reportCallFailure, reportError } from "@/lib/report-error";
import {
    DOCUMENT_STATE_MAX_BYTES,
    DOCUMENT_TOO_LARGE_ERROR,
} from "@/schemas/document";

import { getMissingUpdateAction } from "../actions/get-missing-update";
import { saveDocumentAction } from "../actions/save-document";
import {
    documentMeta,
    normalizeTitle,
    readDocumentTitle,
    writeDocumentTitle,
} from "../lib/document-title";
import { saveUntilClean } from "../lib/save-until-clean";
import type {
    ConnectionStatus,
    PresenceUser,
    ReadOnlyReason,
    SaveFailure,
    SaveState,
} from "../types";
import { resolveEditingSession } from "../lib/editing-session";

/** Origin of updates read from the database: they need no saving. */
const STORED_COPY = "stored-copy";

function fromBase64(base64: string): Uint8Array {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
    return btoa(
        Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
    );
}

export interface UseDocumentCollabOptions {
    documentId: string;
    workspaceId: string;
    initialTitle: string;
    initialContentBase64?: string | null;
    currentUser: {
        id: string;
        name: string;
        image?: string | null;
    };
    /** Signed by `getCollabTicketAction`; null means no live connection at all. */
    collabTicket: CollabTicket | null;
    /** False for guests: the editor stays read-only and nothing is saved. */
    canEdit: boolean;
}

export interface UseDocumentCollabResult {
    ydoc: Y.Doc;
    provider: WebsocketProvider | null;
    saveState: SaveState;
    /** Why the last save failed; meaningful while `saveState` is "failed". */
    saveError: string | null;
    lastSavedAt: Date | null;
    collaborators: PresenceUser[];
    connectionStatus: ConnectionStatus;
    title: string;
    setTitle: (title: string) => void;
    saveNow: () => Promise<void>;
    isReadOnly: boolean;
    readOnlyReason: ReadOnlyReason;
    /** Live updates stopped until the user logs in again; typing still works. */
    isSignedOut: boolean;
    takeOverEditing: () => void;
}

/**
 * Same people with the same name, colour and photo. Awareness re-sends every
 * state on a heartbeat; keeping the old array then spares a re-render.
 */
function isSamePresence(a: PresenceUser[], b: PresenceUser[]): boolean {
    return (
        a.length === b.length &&
        a.every(
            (user, i) =>
                user.id === b[i].id &&
                user.name === b[i].name &&
                user.color === b[i].color &&
                user.avatarUrl === b[i].avatarUrl,
        )
    );
}

export function useDocumentCollab({
    documentId,
    workspaceId,
    initialTitle,
    initialContentBase64,
    currentUser,
    collabTicket,
    canEdit,
}: UseDocumentCollabOptions): UseDocumentCollabResult {
    const sessionIdRef = useRef<string>("");
    const joinedAtRef = useRef<number>(0);
    const takeoverTimestampRef = useRef<number>(0);
    const isReadOnlyRef = useRef<boolean>(false);
    const isDirtyRef = useRef<boolean>(false);
    // Bumped on every local edit, so a save can tell whether edits arrived
    // while it was in flight.
    const changeVersionRef = useRef<number>(0);
    const saveInFlightRef = useRef<Promise<void> | null>(null);
    // The edit version the server refused for good; saving it again would only
    // be refused again, so autosave waits for another edit.
    const rejectedVersionRef = useRef<number>(-1);
    // A new release no longer knows this page's actions; only a reload helps.
    const isOutdatedRef = useRef<boolean>(false);
    // The document changed while another tab of this person was the editor.
    // That tab may have closed before saving, so this one saves if it takes over.
    const changedWhileReadOnlyRef = useRef<boolean>(false);
    // False until this tab first has everything the live room holds.
    const hasSyncedRef = useRef<boolean>(false);

    const [isReadOnly, setIsReadOnly] = useState<boolean>(false);
    const [readOnlyReason, setReadOnlyReason] = useState<ReadOnlyReason>(null);
    // Set once the server says the document or the access is gone.
    const [lostReason, setLostReason] = useState<
        "deleted" | "no_edit_access" | "no_access" | "other_user" | null
    >(null);
    const [isSignedOut, setIsSignedOut] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

    const [ydoc] = useState<Y.Doc>(() => {
        const doc = new Y.Doc();
        if (initialContentBase64) {
            try {
                Y.applyUpdate(doc, fromBase64(initialContentBase64));
            } catch (err) {
                // This also runs while rendering on the server.
                if (typeof window !== "undefined") {
                    reportError("[document] stored copy unreadable", err, {
                        workspaceId,
                        extra: { documentId },
                        throttleKey: `document-unreadable:${documentId}`,
                    });
                }
            }
        }
        return doc;
    });

    // The title lives in the Y.Doc once somebody has renamed the document, so
    // it syncs and merges like the text; until then it is `Document.title`.
    const [title, setTitle] = useState<string>(
        () => readDocumentTitle(ydoc) ?? initialTitle,
    );
    useEffect(() => {
        const meta = documentMeta(ydoc);
        const showTitle = () =>
            setTitle(readDocumentTitle(ydoc) ?? initialTitle);
        meta.observe(showTitle);
        return () => meta.unobserve(showTitle);
    }, [ydoc, initialTitle]);

    const [provider] = useState<WebsocketProvider | null>(() => {
        // Without a ticket the server would refuse every attempt, and the
        // provider retries forever; stay offline instead.
        if (typeof window === "undefined" || !collabTicket) return null;

        const roomName = collabRooms.document(workspaceId, documentId);
        const wsProtocol =
            window.location.protocol === "https:" ? "wss:" : "ws:";
        const wsHostname = window.location.hostname || "localhost";
        const defaultWsUrl = `${wsProtocol}//${wsHostname}:1234`;
        const wsUrl = process.env.NEXT_PUBLIC_COLLAB_WS_URL || defaultWsUrl;

        try {
            const wsProvider = new WebsocketProvider(wsUrl, roomName, ydoc, {
                connect: false,
                params: collabTicket ? { token: collabTicket.token } : {},
            });

            const userColor = getUserColor(currentUser.id);
            wsProvider.awareness.setLocalStateField("user", {
                id: currentUser.id,
                name: currentUser.name,
                color: userColor,
                avatarUrl: currentUser.image ?? null,
            });

            return wsProvider;
        } catch (err) {
            reportError("[document] live room failed", err, {
                throttleKey: "document-room",
            });
            return null;
        }
    });

    // Seeded to constants, not from `provider`: it is null while rendering
    // on the server and set in the browser, so seeding from it made the
    // hydrating render differ from the server HTML. The provider's status
    // events update both (as in `useWorkspaceChat`); the connection status
    // starts from the ticket, a server prop that is the same in both renders.
    const [saveState, setSaveState] = useState<SaveState>("idle");

    const [collaborators, setCollaborators] = useState<PresenceUser[]>(() => [
        {
            id: currentUser.id,
            name: currentUser.name || "Anonymous",
            color: getUserColor(currentUser.id),
            avatarUrl: currentUser.image ?? null,
            lastActive: 0,
        },
    ]);

    const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
        collabTicket ? "connecting" : "disconnected",
    );

    const mayEdit = canEdit && lostReason === null;
    const isLocked = isReadOnly || !mayEdit;
    const mayEditRef = useRef(mayEdit);
    useEffect(() => {
        mayEditRef.current = mayEdit;
    }, [mayEdit]);

    // A deleted document has no live room to stay in; nor may this page go on
    // syncing once someone else is logged in. Final until a reload.
    const hasLeftRoomRef = useRef(false);
    useEffect(() => {
        if (lostReason === "deleted" || lostReason === "other_user") {
            hasLeftRoomRef.current = true;
            provider?.disconnect();
        }
    }, [lostReason, provider]);

    useEffect(() => {
        isReadOnlyRef.current = isLocked;
    }, [isLocked]);

    const markDirty = useCallback(() => {
        isDirtyRef.current = true;
        changeVersionRef.current += 1;
        setSaveState((prev) => (prev === "offline" ? "offline" : "pending"));
    }, []);

    /** The document or the edit access is gone: lock the editor, keep the text. */
    const endEditing = useCallback(
        (reason: "deleted" | "forbidden" | "other_user") => {
            isDirtyRef.current = false;
            setLostReason((prev) => {
                if (prev === "other_user") return prev;
                if (reason !== "forbidden") return reason;
                // Being out of the workspace explains more than a refused save.
                return prev ?? "no_edit_access";
            });
        },
        [],
    );

    // Save procedure. One save runs at a time: a request made while one is
    // in flight joins it, and edits typed meanwhile stay dirty for the next.
    // The server merges, so saving is safe even before this tab has synced.
    // A tab that another one took over still saves what it had typed; only
    // people who may not edit never save.
    const performSave = useCallback((): Promise<void> => {
        if (saveInFlightRef.current) return saveInFlightRef.current;
        if (!isDirtyRef.current || !mayEditRef.current) {
            return Promise.resolve();
        }

        const version = changeVersionRef.current;
        // Offline attempts repeat; do not flash "Saving…" at each one.
        setSaveState((prev) => (prev === "offline" ? prev : "saving"));

        const fail = ({ code, error }: SaveFailure) => {
            if (
                code === "deleted" ||
                code === "forbidden" ||
                code === "other_user"
            ) {
                endEditing(code);
            }
            if (code === "rejected") rejectedVersionRef.current = version;
            setSaveError(error);
            setSaveState("failed");
        };

        const save = (async () => {
            try {
                const state = Y.encodeStateAsUpdate(ydoc);
                if (state.byteLength > DOCUMENT_STATE_MAX_BYTES) {
                    fail({ code: "rejected", error: DOCUMENT_TOO_LARGE_ERROR });
                    return;
                }

                const result = await saveDocumentAction({
                    id: documentId,
                    workspaceId,
                    userId: currentUser.id,
                    contentBase64: toBase64(state),
                });

                isOutdatedRef.current = false;
                if (result.success) {
                    // Only what existed when the snapshot was taken is saved.
                    const caughtUp = changeVersionRef.current === version;
                    if (caughtUp) isDirtyRef.current = false;
                    setSaveState(caughtUp ? "saved" : "pending");
                    setLastSavedAt(new Date(result.data.updatedAt));
                } else {
                    fail(result);
                }
            } catch (err) {
                // Before the offline check: the server did answer, and this
                // page's live connection ends too, as its ticket cannot be
                // renewed either.
                if (isOutdatedPageError(err)) {
                    isOutdatedRef.current = true;
                    fail({
                        code: "failed",
                        error: "The app was updated. Reload the page to save your latest changes.",
                    });
                    return;
                }
                // The request never got an answer. Without a connection that
                // is expected: the text is in IndexedDB, and the next sync or
                // interval saves it.
                if (
                    navigator.onLine === false ||
                    (provider && !provider.wsconnected)
                ) {
                    setSaveState("offline");
                    return;
                }
                reportCallFailure("[document] autosave call failed", err, {
                    workspaceId,
                    extra: { documentId },
                });
                fail({
                    code: "failed",
                    error: "Could not reach the server. Trying again every few seconds.",
                });
            } finally {
                saveInFlightRef.current = null;
            }
        })();
        saveInFlightRef.current = save;
        return save;
    }, [documentId, workspaceId, currentUser.id, ydoc, provider, endEditing]);

    useCollabTicketRenewal(
        provider,
        collabTicket,
        { kind: "document", workspaceId, documentId },
        {
            onTicket: (ticket) => {
                setIsSignedOut(false);
                // Final until a reload: the live room dropped what was typed
                // since, and later edits would build on text it never got.
                if (ticket.readOnly && canEdit) endEditing("forbidden");
            },
            onRefused: (reason) => {
                if (reason === "signed_out") {
                    // Unsaved edits stay dirty; they save after the next login.
                    setIsSignedOut(true);
                    return;
                }
                setIsSignedOut(false);
                endEditing(reason);
                if (reason === "forbidden") setLostReason("no_access");
            },
        },
        lostReason === "other_user",
    );

    // The room may have been empty, and so freed, since this tab was last in
    // it: what others wrote meanwhile is then only in the database.
    const { run: fetchMissing } = useRetrier(async () => {
        // The next sync asks again
        if (!provider?.synced) return true;
        try {
            const missing = await getMissingUpdateAction({
                id: documentId,
                workspaceId,
                userId: currentUser.id,
                stateVectorBase64: toBase64(Y.encodeStateVector(ydoc)),
            });
            if (missing) {
                Y.applyUpdate(ydoc, fromBase64(missing), STORED_COPY);
            }
            return true;
        } catch (err) {
            reportCallFailure("[document] refresh call failed", err, {
                workspaceId,
                extra: { documentId },
            });
            // Only a reload helps then
            return isOutdatedPageError(err);
        }
    });

    const takeOverEditing = useCallback(() => {
        if (!provider) return;
        const now = Date.now();
        takeoverTimestampRef.current = now;
        provider.awareness.setLocalStateField("session", {
            sessionId: sessionIdRef.current,
            joinedAt: joinedAtRef.current,
            takeoverTimestamp: now,
        });
    }, [provider]);

    // Setup Local Persistence (IndexedDB) and WebSocket event listeners
    useEffect(() => {
        if (!sessionIdRef.current) {
            sessionIdRef.current =
                typeof crypto !== "undefined" &&
                typeof crypto.randomUUID === "function"
                    ? crypto.randomUUID()
                    : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        }
        if (joinedAtRef.current === 0) {
            joinedAtRef.current = Date.now();
        }

        // Per user: it can hold text that was never saved, which the next
        // person to log in here would otherwise save as theirs.
        const indexeddbProvider = new IndexeddbPersistence(
            `crdt-doc-${documentId}-${currentUser.id}`,
            ydoc,
        );

        if (!provider) {
            return () => {
                indexeddbProvider.destroy();
            };
        }

        const userColor = getUserColor(currentUser.id);
        provider.awareness.setLocalStateField("user", {
            id: currentUser.id,
            name: currentUser.name,
            color: userColor,
            avatarUrl: currentUser.image ?? null,
        });

        provider.awareness.setLocalStateField("session", {
            sessionId: sessionIdRef.current,
            joinedAt: joinedAtRef.current,
            takeoverTimestamp: takeoverTimestampRef.current,
        });

        const handleStatus = (event: { status: string }) => {
            if (event.status === "connected") {
                setConnectionStatus("connected");
                // With unsaved edits it stays "offline" until they are saved,
                // right after the sync below.
                setSaveState((prev) =>
                    prev === "offline" && !isDirtyRef.current ? "idle" : prev,
                );
            } else if (event.status === "connecting") {
                setConnectionStatus("connecting");
            } else {
                setConnectionStatus("disconnected");
                if (!isOutdatedRef.current) setSaveState("offline");
            }
        };

        const handleSync = (isSynced: boolean) => {
            if (isSynced) {
                setConnectionStatus("synced");
                hasSyncedRef.current = true;
                // Edits made offline: save them now that this tab has also
                // received what everyone else did meanwhile.
                void performSave();
                fetchMissing();
            }
        };

        const handleAwarenessChange = () => {
            const states = provider.awareness.getStates();
            if (!states) return;

            const users: PresenceUser[] = [];
            const mySessions: Array<{
                clientId: number;
                sessionId: string;
                joinedAt: number;
                takeoverTimestamp: number;
            }> = [];

            states.forEach((state, clientId) => {
                if (state.user) {
                    const userId =
                        typeof state.user.id === "string" && state.user.id
                            ? state.user.id
                            : clientId === provider.awareness.clientID
                              ? currentUser.id
                              : `user-${clientId}`;
                    const userName =
                        state.user.name || "Anonymous Collaborator";
                    const color = state.user.color || getUserColor(userId);
                    const avatarUrl = state.user.avatarUrl || null;

                    users.push({
                        id: userId,
                        name: userName,
                        color,
                        avatarUrl,
                        lastActive: Date.now(),
                    });

                    if (
                        userId === currentUser.id ||
                        state.user.id === currentUser.id
                    ) {
                        const sess =
                            (state.session as
                                | {
                                      sessionId?: string;
                                      joinedAt?: number;
                                      takeoverTimestamp?: number;
                                  }
                                | undefined) || {};
                        const sessId =
                            typeof sess.sessionId === "string"
                                ? sess.sessionId
                                : String(clientId);
                        const joinedAt =
                            typeof sess.joinedAt === "number"
                                ? sess.joinedAt
                                : 0;
                        const takeover =
                            typeof sess.takeoverTimestamp === "number"
                                ? sess.takeoverTimestamp
                                : 0;
                        mySessions.push({
                            clientId,
                            sessionId: sessId,
                            joinedAt,
                            takeoverTimestamp: takeover,
                        });
                    }
                }
            });

            // Ensure current user is always included in active collaborators
            const hasCurrentUser = users.some((u) => u.id === currentUser.id);
            if (!hasCurrentUser) {
                users.push({
                    id: currentUser.id,
                    name: currentUser.name || "Anonymous",
                    color: getUserColor(currentUser.id),
                    avatarUrl: currentUser.image ?? null,
                    lastActive: Date.now(),
                });
            }

            // Deduplicate by user ID for collaborator avatars
            const uniqueUsers = Array.from(
                new Map(users.map((u) => [u.id, u])).values(),
            );

            // Sort so current user is always first, then other collaborators alphabetically
            uniqueUsers.sort((a, b) => {
                if (a.id === currentUser.id) return -1;
                if (b.id === currentUser.id) return 1;
                return a.name.localeCompare(b.name);
            });

            setCollaborators((prev) =>
                isSamePresence(prev, uniqueUsers) ? prev : uniqueUsers,
            );

            // Multi-session conflict resolution for currentUser
            const verdict = resolveEditingSession(mySessions, {
                clientId: provider.awareness.clientID,
                sessionId: sessionIdRef.current,
                joinedAt: joinedAtRef.current,
            });

            // Now, not after the next render: the first sync, which may save,
            // can come right behind this message.
            const wasReadOnly = isReadOnlyRef.current;
            isReadOnlyRef.current = !verdict.editing || !mayEditRef.current;

            if (verdict.editing) {
                if (
                    wasReadOnly &&
                    !isReadOnlyRef.current &&
                    changedWhileReadOnlyRef.current
                ) {
                    changedWhileReadOnlyRef.current = false;
                    markDirty();
                }
                setIsReadOnly((prev) => {
                    // Not for a guest, or once access is gone, whichever tab wins.
                    if (prev && mayEditRef.current) {
                        import("sonner").then(({ toast }) => {
                            toast.success("Edit access active", {
                                description: verdict.alone
                                    ? "You now have edit access to this document."
                                    : "You have edit access in this session.",
                                duration: 3000,
                            });
                        });
                    }
                    return false;
                });
                setReadOnlyReason(null);
            } else {
                // What this tab still has to save keeps its real state.
                if (!isDirtyRef.current) {
                    setSaveState((prev) =>
                        prev === "offline" ? "offline" : "saved",
                    );
                }
                // The other tab takes this one's text for a peer's edit and
                // does not save it. If this fails, the interval repeats it.
                if (!wasReadOnly) {
                    void saveUntilClean(performSave, () => isDirtyRef.current);
                }
                setIsReadOnly(true);
                setReadOnlyReason(verdict.reason);
            }
        };

        // Immediately sync awareness state
        handleAwarenessChange();

        provider.on("status", handleStatus);
        provider.on("sync", handleSync);
        provider.awareness.on("change", handleAwarenessChange);
        provider.awareness.on("update", handleAwarenessChange);
        if (!hasLeftRoomRef.current) provider.connect();

        return () => {
            provider.off("status", handleStatus);
            provider.off("sync", handleSync);
            provider.awareness.off("change", handleAwarenessChange);
            provider.awareness.off("update", handleAwarenessChange);
            provider.disconnect();
            indexeddbProvider.destroy();
        };
    }, [
        documentId,
        ydoc,
        provider,
        currentUser.id,
        currentUser.name,
        currentUser.image,
        performSave,
        markDirty,
        fetchMissing,
    ]);

    // Mark document dirty on Y.Doc updates ONLY if active editor
    useEffect(() => {
        const handleUpdate = (_update: Uint8Array, origin: unknown) => {
            if (origin === STORED_COPY) return;
            if (isReadOnlyRef.current) {
                changedWhileReadOnlyRef.current = true;
                return;
            }
            // Peers save their own edits. What arrives before the first sync
            // does count, from the room or from IndexedDB: it only fires for
            // edits the stored copy lacked, whose author may have closed or
            // reloaded the tab before saving them.
            if (origin instanceof WebsocketProvider && hasSyncedRef.current) {
                return;
            }
            markDirty();
        };

        ydoc.on("update", handleUpdate);
        return () => {
            ydoc.off("update", handleUpdate);
        };
    }, [ydoc, markDirty]);

    // FR-10: 5-second dirty-checked autosave interval, plus a flush whenever
    // the editor is about to stop being seen: leaving it in-app (unmount),
    // switching tabs, or the page being hidden or closed. A closing tab may
    // still cut that last request short; the interval keeps the gap small.
    useEffect(() => {
        const flush = () => {
            void performSave();
        };
        const handleVisibilityChange = () => {
            if (document.visibilityState === "hidden") flush();
        };

        let waitedForSync = false;
        const autosave = () => {
            if (rejectedVersionRef.current === changeVersionRef.current) return;
            // Reconnected but not synced yet: the sync saves. Wait one tick
            // at most, in case it never completes.
            if (provider?.wsconnected && !provider.synced && !waitedForSync) {
                waitedForSync = true;
                return;
            }
            waitedForSync = false;
            flush();
        };

        const intervalId = setInterval(autosave, 5000);
        document.addEventListener("visibilitychange", handleVisibilityChange);
        window.addEventListener("pagehide", flush);

        return () => {
            clearInterval(intervalId);
            document.removeEventListener(
                "visibilitychange",
                handleVisibilityChange,
            );
            window.removeEventListener("pagehide", flush);
            // Leaving the editor: a save already in flight would be joined
            // and the edits typed during it dropped, so save until clean.
            void saveUntilClean(performSave, () => isDirtyRef.current);
        };
    }, [performSave, provider]);

    // Writing the map marks the document dirty, like typing in the body.
    const handleTitleChange = useCallback(
        (newTitle: string) => {
            if (isReadOnlyRef.current) return;
            const next = normalizeTitle(newTitle);
            const current = readDocumentTitle(ydoc) ?? initialTitle;
            if (next && next !== current) writeDocumentTitle(ydoc, next);
        },
        [ydoc, initialTitle],
    );

    const effectiveSaveState: SaveState =
        mayEdit || saveState === "offline" ? saveState : "saved";

    const resolveReadOnlyReason = (): ReadOnlyReason => {
        if (
            lostReason === "deleted" ||
            lostReason === "no_access" ||
            lostReason === "other_user"
        ) {
            return lostReason;
        }
        if (!canEdit) return "guest";
        return lostReason ?? readOnlyReason;
    };

    return {
        ydoc,
        provider,
        saveState: effectiveSaveState,
        saveError,
        lastSavedAt,
        collaborators,
        connectionStatus,
        title,
        setTitle: handleTitleChange,
        saveNow: performSave,
        isReadOnly: isLocked,
        readOnlyReason: resolveReadOnlyReason(),
        isSignedOut,
        takeOverEditing,
    };
}
