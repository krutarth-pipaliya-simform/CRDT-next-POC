"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IndexeddbPersistence } from "y-indexeddb";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import { useCollabTicketRenewal } from "@/features/collab/hooks/use-collab-ticket-renewal";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import { getUserColor } from "@/lib/presence";

import { saveDocumentAction } from "../actions/save-document";
import { saveUntilClean } from "../lib/save-until-clean";
import type {
    ConnectionStatus,
    PresenceUser,
    ReadOnlyReason,
    SaveState,
} from "../types";
import { resolveEditingSession } from "../lib/editing-session";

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
    lastSavedAt: Date | null;
    collaborators: PresenceUser[];
    connectionStatus: ConnectionStatus;
    title: string;
    setTitle: (title: string) => void;
    saveNow: () => Promise<void>;
    isReadOnly: boolean;
    readOnlyReason: ReadOnlyReason;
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
    const titleRef = useRef<string>(initialTitle);

    const [isReadOnly, setIsReadOnly] = useState<boolean>(false);
    const [readOnlyReason, setReadOnlyReason] = useState<ReadOnlyReason>(null);
    const [title, setTitle] = useState<string>(initialTitle);
    const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

    const [ydoc] = useState<Y.Doc>(() => {
        const doc = new Y.Doc();
        if (initialContentBase64) {
            try {
                const binary = Uint8Array.from(
                    atob(initialContentBase64),
                    (c) => c.charCodeAt(0),
                );
                Y.applyUpdate(doc, binary);
            } catch (err) {
                console.error(
                    "[Yjs] Failed to apply initial content update:",
                    err,
                );
            }
        }
        return doc;
    });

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
            console.warn(
                "[Collab] Failed to instantiate WebsocketProvider:",
                err,
            );
            return null;
        }
    });

    useCollabTicketRenewal(provider, collabTicket, {
        kind: "document",
        workspaceId,
        documentId,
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

    useEffect(() => {
        titleRef.current = title;
    }, [title]);

    const isLocked = isReadOnly || !canEdit;
    const canEditRef = useRef(canEdit);
    useEffect(() => {
        canEditRef.current = canEdit;
    }, [canEdit]);

    useEffect(() => {
        isReadOnlyRef.current = isLocked;
        if (isLocked) {
            isDirtyRef.current = false;
        }
    }, [isLocked]);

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

        const indexeddbProvider = new IndexeddbPersistence(
            `crdt-doc-${documentId}`,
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
                setSaveState((prev) => (prev === "offline" ? "idle" : prev));
            } else if (event.status === "connecting") {
                setConnectionStatus("connecting");
            } else {
                setConnectionStatus("disconnected");
                setSaveState("offline");
            }
        };

        const handleSync = (isSynced: boolean) => {
            if (isSynced) {
                setConnectionStatus("synced");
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

            if (verdict.editing) {
                setIsReadOnly((prev) => {
                    // A guest never gets edit access, whichever tab wins.
                    if (prev && canEditRef.current) {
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
                isDirtyRef.current = false;
                setSaveState((prev) =>
                    prev === "offline" ? "offline" : "saved",
                );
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
        provider.connect();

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
    ]);

    // Mark document dirty on Y.Doc updates ONLY if active editor
    useEffect(() => {
        const handleUpdate = (_update: Uint8Array, origin: unknown) => {
            if (isReadOnlyRef.current) return;
            // Ignore updates coming from IndexedDB persistence or remote WebSocket sync
            if (
                origin instanceof IndexeddbPersistence ||
                origin instanceof WebsocketProvider
            ) {
                return;
            }
            isDirtyRef.current = true;
            changeVersionRef.current += 1;
            setSaveState((prev) =>
                prev === "offline" ? "offline" : "pending",
            );
        };

        ydoc.on("update", handleUpdate);
        return () => {
            ydoc.off("update", handleUpdate);
        };
    }, [ydoc]);

    // Save procedure. One save runs at a time: a request made while one is
    // in flight joins it, and edits typed meanwhile stay dirty for the next.
    const performSave = useCallback((): Promise<void> => {
        if (saveInFlightRef.current) return saveInFlightRef.current;
        if (!isDirtyRef.current || isReadOnlyRef.current) {
            return Promise.resolve();
        }

        const version = changeVersionRef.current;
        setSaveState("saving");
        const save = (async () => {
            try {
                const updateState = Y.encodeStateAsUpdate(ydoc);
                const binaryString = Array.from(updateState, (byte) =>
                    String.fromCharCode(byte),
                ).join("");
                const contentBase64 = btoa(binaryString);

                const result = await saveDocumentAction({
                    id: documentId,
                    workspaceId,
                    title: titleRef.current,
                    contentBase64,
                });

                if (result.success) {
                    // Only what existed when the snapshot was taken is saved.
                    const caughtUp = changeVersionRef.current === version;
                    if (caughtUp) isDirtyRef.current = false;
                    setSaveState(caughtUp ? "saved" : "pending");
                    setLastSavedAt(new Date(result.data.updatedAt));
                } else {
                    setSaveState("failed");
                }
            } catch (err) {
                console.error("[Autosave] Failed to persist document:", err);
                setSaveState("failed");
            } finally {
                saveInFlightRef.current = null;
            }
        })();
        saveInFlightRef.current = save;
        return save;
    }, [documentId, workspaceId, ydoc]);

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

        const intervalId = setInterval(flush, 5000);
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
            void saveUntilClean(
                performSave,
                () => isDirtyRef.current && !isReadOnlyRef.current,
            );
        };
    }, [performSave]);

    const handleTitleChange = useCallback((newTitle: string) => {
        if (isReadOnlyRef.current) return;
        setTitle(newTitle);
        titleRef.current = newTitle;
        isDirtyRef.current = true;
        changeVersionRef.current += 1;
        setSaveState("pending");
    }, []);

    const effectiveSaveState: SaveState = isLocked
        ? saveState === "offline"
            ? "offline"
            : "saved"
        : saveState;

    return {
        ydoc,
        provider,
        saveState: effectiveSaveState,
        lastSavedAt,
        collaborators,
        connectionStatus,
        title,
        setTitle: handleTitleChange,
        saveNow: performSave,
        isReadOnly: isLocked,
        readOnlyReason: canEdit ? readOnlyReason : "guest",
        takeOverEditing,
    };
}
