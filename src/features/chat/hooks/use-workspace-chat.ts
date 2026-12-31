"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

import { useCollabTicketRenewal } from "@/features/collab/hooks/use-collab-ticket-renewal";
import {
    destroyProvider,
    refreshAwarenessOnReconnect,
} from "@/features/collab/lib/provider-lifecycle";
import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { useRetrier } from "@/hooks/use-retrier";
import { collabRooms, type CollabTicket } from "@/lib/collab-rooms";
import { isOutdatedPageError } from "@/lib/network-error";
import { getUserColor } from "@/lib/presence";
import { reportCallFailure, reportError } from "@/lib/report-error";
import { chatAwarenessSchema } from "@/schemas/awareness";
import { chatAttachmentKind, chatBroadcastSchema } from "@/schemas/chat";

import { refreshMessagesAction } from "../actions/refresh-messages";
import { sendMessageAction } from "../actions/send-message";
import { createMessageId } from "../lib/message-id";
import {
    deletedMessageIds,
    localMessageId,
    mergeStoredMessages,
    sortByCreatedAt,
} from "../lib/stored-messages";
import {
    CHAT_BROADCAST_LIMIT,
    CHAT_HISTORY_LIMIT,
    TYPING_THROTTLE_MS,
    TYPING_TIMEOUT_MS,
    type ChatAccess,
    type ChatAuthor,
    type ChatBroadcast,
    type ChatConnectionStatus,
    type ChatMessage,
    type ChatPresenceUser,
    type ChatReadReceipt,
} from "../types";
import { useChatReadReceipts } from "./use-chat-read-receipts";

const MESSAGES_KEY = "messages";
/** Cadence at which stale typing flags are re-evaluated. */
const TYPING_SWEEP_MS = 1_000;
/** Time for the last message of someone who left to be stored. */
const PEER_LEFT_REFRESH_MS = 2_000;

export interface UseWorkspaceChatOptions {
    workspaceId: string;
    initialMessages: ChatMessage[];
    currentUser: {
        id: string;
        name: string;
        image?: string | null;
    };
    /** GUEST members read the channel without contributing presence noise or messages. */
    canPost: boolean;
    /** Members' persisted read cursors, from `getChatReadReceipts`. */
    initialReadReceipts: ChatReadReceipt[];
    /** The reader is scrolled to the newest message, so it counts as seen. */
    isViewingLatest: boolean;
    /** Signed by `getCollabTicketAction`; null means no live connection at all. */
    collabTicket: CollabTicket | null;
}

export interface UseWorkspaceChatResult {
    messages: ChatMessage[];
    participants: ChatPresenceUser[];
    typingUsers: ChatPresenceUser[];
    connectionStatus: ChatConnectionStatus;
    /** What renewing the connection last found out about the user's access. */
    access: ChatAccess;
    isSending: boolean;
    /** Other members whose read cursor stops at each message, keyed by message id. */
    seenBy: ReadonlyMap<string, ChatAuthor[]>;
    sendMessage: (body: string, file?: File | null) => Promise<void>;
    notifyTyping: () => void;
    retryMessage: (messageId: string) => Promise<void>;
}

/** Entries any peer wrote to the room are parsed; one that does not parse is dropped. */
function parseBroadcasts(values: unknown[]): ChatBroadcast[] {
    const broadcasts: ChatBroadcast[] = [];
    for (const value of values) {
        const parsed = chatBroadcastSchema.safeParse(value);
        if (parsed.success) broadcasts.push(parsed.data);
    }
    return broadcasts;
}

/** A message waiting to be (re)delivered: what the user typed and attached. */
interface PendingMessage {
    /** The row's id on the server, the same on every attempt. */
    messageId: string;
    body: string;
    file: File | null;
}

function resolveWebSocketUrl(): string {
    const configured = process.env.NEXT_PUBLIC_COLLAB_WS_URL;
    if (configured) return configured;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const hostname = window.location.hostname || "localhost";
    return `${protocol}//${hostname}:1234`;
}

/**
 * Realtime workspace chat over the shared Yjs collaboration server.
 *
 * PostgreSQL is the source of truth: a message is persisted by a Server Action first,
 * then appended to a `Y.Array` that fans it out to every other connected client.
 * Awareness carries online presence and typing state. Messages are de-duplicated by
 * database id, so the seeded history and the CRDT replay converge on one list.
 * The room can miss a message (its sender closed the tab before announcing it),
 * so the list is also read again on every sync and when someone leaves.
 */
export function useWorkspaceChat({
    workspaceId,
    initialMessages,
    currentUser,
    canPost: canPostOnLoad,
    initialReadReceipts,
    isViewingLatest,
    collabTicket,
}: UseWorkspaceChatOptions): UseWorkspaceChatResult {
    const lastTypingSentRef = useRef<number>(0);
    // Per client. Kept when one leaves: a reconnect brings the same ping back.
    const typingPingsRef = useRef(
        new Map<number, { typingAt: number; receivedAt: number }>(),
    );
    const pendingRef = useRef<Map<string, PendingMessage>>(new Map());
    // Text messages whose request failed on the way. `pendingRef` has the order
    // they were typed in; here a failed retry moves to the end. A message the
    // server refused is not here: repeating it would be refused again. Files
    // wait for "Try again", so an upload never starts on its own.
    const unsentRef = useRef<Set<string>>(new Set());

    const [messages, setMessages] = useState<ChatMessage[]>(() =>
        sortByCreatedAt(initialMessages),
    );
    // Ids are never reused, so what was deleted stays out even though the
    // room may still hold it.
    const deletedRef = useRef<Set<string>>(new Set());
    // What the database, not only the room, is known to have (had)
    const storedRef = useRef(
        new Map(initialMessages.map((message) => [message.id, message])),
    );
    // What only the room has shown so far; any member can write there
    const unconfirmedRef = useRef(new Map<string, ChatBroadcast>());
    const deliveriesRef = useRef<Set<Promise<unknown>>>(new Set());
    const roomVisitsRef = useRef({ latest: 0 });
    const [isSending, setIsSending] = useState(false);
    const [baseParticipants, setBaseParticipants] = useState<
        ChatPresenceUser[]
    >([]);
    const [typingUserIds, setTypingUserIds] = useState<ReadonlySet<string>>(
        () => new Set<string>(),
    );

    const [ydoc] = useState<Y.Doc>(() => new Y.Doc());

    // Opened by an effect below, which also destroys it.
    const [provider, setProvider] = useState<WebsocketProvider | null>(null);
    const [openingTicket] = useState(collabTicket);

    const [access, setAccess] = useState<ChatAccess>("unchanged");
    const canPost =
        canPostOnLoad && (access === "unchanged" || access === "signed_out");

    useCollabTicketRenewal(
        provider,
        collabTicket,
        { kind: "chat", workspaceId },
        {
            onTicket: (ticket) =>
                setAccess((prev) => {
                    // Final until a reload
                    if (prev === "other_user") return prev;
                    return ticket.readOnly && canPostOnLoad
                        ? "read_only"
                        : "unchanged";
                }),
            onRefused: (reason) =>
                setAccess(
                    reason === "signed_out" || reason === "other_user"
                        ? reason
                        : "none",
                ),
        },
        access === "other_user",
    );
    // For the effect that connects, which a refresh can run again
    const hasEndedRef = useRef(false);
    useEffect(() => {
        hasEndedRef.current = access === "other_user";
    }, [access]);

    // Seeded from the ticket (a server prop, the same in both renders), never
    // from the provider, which only exists in the browser; the status effects
    // below settle it within a tick of mounting
    const [connectionStatus, setConnectionStatus] =
        useState<ChatConnectionStatus>(
            collabTicket ? "connecting" : "disconnected",
        );

    const mergeBroadcasts = useCallback((incoming: ChatBroadcast[]) => {
        if (incoming.length === 0) return;

        for (const broadcast of incoming) {
            const { id } = broadcast;
            if (!storedRef.current.has(id) && !deletedRef.current.has(id)) {
                unconfirmedRef.current.set(id, broadcast);
            }
        }

        setMessages((prev) => {
            const byId = new Map(prev.map((message) => [message.id, message]));
            let changed = false;

            for (const broadcast of incoming) {
                if (deletedRef.current.has(broadcast.id)) continue;
                const existing = byId.get(broadcast.id);
                if (existing && existing.deliveryState === "sent") continue;

                byId.set(broadcast.id, {
                    ...broadcast,
                    deliveryState: "sent",
                });
                changed = true;
            }

            return changed ? sortByCreatedAt(Array.from(byId.values())) : prev;
        });
    }, []);

    // Observe the shared message array
    useEffect(() => {
        const yMessages = ydoc.getArray<ChatBroadcast>(MESSAGES_KEY);

        const syncFromDoc = () => {
            mergeBroadcasts(parseBroadcasts(yMessages.toArray()));
        };

        syncFromDoc();
        yMessages.observe(syncFromDoc);

        return () => {
            yMessages.unobserve(syncFromDoc);
        };
    }, [ydoc, mergeBroadcasts]);

    const applyStored = useCallback(
        (
            known: Pick<ChatMessage, "id" | "createdAt">[],
            stored: ChatMessage[],
            isCutOff: boolean,
        ) => {
            for (const id of deletedMessageIds(known, stored, isCutOff)) {
                deletedRef.current.add(id);
                storedRef.current.delete(id);
                unconfirmedRef.current.delete(id);
            }
            for (const message of stored) {
                if (!deletedRef.current.has(message.id)) {
                    storedRef.current.set(message.id, message);
                    unconfirmedRef.current.delete(message.id);
                }
            }
            setMessages((prev) =>
                mergeStoredMessages(prev, stored, deletedRef.current),
            );
        },
        [],
    );

    // A refresh of the page brings newer history
    const historyRef = useRef(initialMessages);
    useEffect(() => {
        const previous = historyRef.current;
        if (previous === initialMessages) return;
        historyRef.current = initialMessages;
        applyStored(
            // An empty list can also mean that access ended
            initialMessages.length > 0 ? previous : [],
            initialMessages,
            initialMessages.length >= CHAT_HISTORY_LIMIT,
        );
    }, [initialMessages, applyStored]);

    const { run: refreshMessages } = useRetrier(async () => {
        // The next sync asks again
        if (!provider?.synced) return true;

        // Only rows from the database decide what is read. The rest is looked
        // up by id.
        const known = Array.from(storedRef.current.values());
        const oldest = known.reduce<string | undefined>(
            (min, { createdAt }) =>
                min === undefined || Date.parse(createdAt) < Date.parse(min)
                    ? createdAt
                    : min,
            undefined,
        );
        const unconfirmed = Array.from(unconfirmedRef.current.values()).slice(
            -CHAT_BROADCAST_LIMIT,
        );
        try {
            const refreshed = await refreshMessagesAction({
                workspaceId,
                userId: currentUser.id,
                since: oldest,
                unconfirmedIds: unconfirmed.map(({ id }) => id),
            });
            if (refreshed) {
                const { recent, confirmed } = refreshed;
                applyStored(unconfirmed, confirmed, false);
                applyStored(
                    known,
                    recent,
                    recent.length >= CHAT_BROADCAST_LIMIT,
                );
            }
            return true;
        } catch (error) {
            reportCallFailure("[chat] refresh call failed", error, {
                workspaceId,
            });
            // Only a reload helps then
            return isOutdatedPageError(error);
        }
    });
    const { schedule: refreshMessagesSoon } = useDebouncedCallback(
        refreshMessages,
        PEER_LEFT_REFRESH_MS,
    );

    /**
     * Recomputes which peers are currently typing.
     *
     * Awareness goes quiet once a peer stops, so this runs both on every awareness
     * update and on a timer — the timer is what actually expires a stale flag.
     */
    const sweepTyping = useCallback(() => {
        if (!provider) return;

        const { awareness } = provider;
        const stillTyping = new Set<string>();
        const pings = typingPingsRef.current;

        awareness.getStates().forEach((state, clientId) => {
            const parsed = chatAwarenessSchema.safeParse(state);
            if (!parsed.success || !parsed.data.typing) return;
            const { user, typing } = parsed.data;
            if (clientId === awareness.clientID) return;
            if (user.id === currentUser.id) return;

            // The peer's clock can be wrong: its time only tells a new ping
            // from a repeated one, and 0 means it stopped.
            const { typingAt } = typing;
            let ping = pings.get(clientId);
            if (ping?.typingAt !== typingAt) {
                ping = { typingAt, receivedAt: Date.now() };
                pings.set(clientId, ping);
            }

            if (
                typingAt > 0 &&
                Date.now() - ping.receivedAt < TYPING_TIMEOUT_MS
            ) {
                stillTyping.add(user.id);
            }
        });

        setTypingUserIds((previous) => {
            const unchanged =
                previous.size === stillTyping.size &&
                Array.from(stillTyping).every((id) => previous.has(id));
            return unchanged ? previous : stillTyping;
        });
    }, [provider, currentUser.id]);

    useEffect(() => {
        const intervalId = setInterval(sweepTyping, TYPING_SWEEP_MS);
        return () => clearInterval(intervalId);
    }, [sweepTyping]);

    // Messages on their way are announced in the room once they are stored, so
    // whatever leaves the room waits for them.
    const afterDeliveries = useCallback((leave: () => void) => {
        const deliveries = deliveriesRef.current;
        const wait = async () => {
            while (deliveries.size > 0) await Promise.allSettled(deliveries);
            leave();
        };
        if (deliveries.size > 0) void wait();
        else leave();
    }, []);

    // Connect the provider and publish presence
    useEffect(() => {
        if (!provider) return;

        const { awareness } = provider;

        awareness.setLocalStateField("user", {
            id: currentUser.id,
            name: currentUser.name,
            color: getUserColor(currentUser.id),
            avatarUrl: currentUser.image ?? null,
        });
        awareness.setLocalStateField("typing", { typingAt: 0 });

        const handleStatus = (event: { status: string }) => {
            if (event.status === "connected") {
                setConnectionStatus("connected");
            } else if (event.status === "connecting") {
                setConnectionStatus("connecting");
            } else {
                setConnectionStatus("disconnected");
            }
        };

        const handleSync = (isSynced: boolean) => {
            if (!isSynced) return;
            setConnectionStatus("synced");
            refreshMessages();
        };

        // Closing a tab can lose the announcement of a message it just sent
        const handlePeerLeft = ({ removed }: { removed: number[] }) => {
            if (removed.length > 0) refreshMessagesSoon();
        };

        const handleAwarenessChange = () => {
            const states = awareness.getStates();
            const byUserId = new Map<string, ChatPresenceUser>();

            states.forEach((state, clientId) => {
                const parsed = chatAwarenessSchema.safeParse(state);
                if (!parsed.success) return;
                const { user } = parsed.data;

                const isSelf =
                    user.id === currentUser.id ||
                    clientId === awareness.clientID;

                byUserId.set(user.id, {
                    id: user.id,
                    name: user.name || "Anonymous",
                    color: user.color || getUserColor(user.id),
                    avatarUrl: user.avatarUrl ?? null,
                    isTyping: false,
                    isSelf,
                });
            });

            const next = Array.from(byUserId.values()).sort((a, b) => {
                if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
                return a.name.localeCompare(b.name);
            });

            // Awareness re-sends every state on a heartbeat and on each
            // peer's typing ping; keep the old array when nobody changed.
            setBaseParticipants((prev) =>
                prev.length === next.length &&
                prev.every(
                    (p, i) =>
                        p.id === next[i].id &&
                        p.name === next[i].name &&
                        p.color === next[i].color &&
                        p.avatarUrl === next[i].avatarUrl &&
                        p.isSelf === next[i].isSelf,
                )
                    ? prev
                    : next,
            );
            sweepTyping();
        };

        handleAwarenessChange();

        provider.on("status", handleStatus);
        provider.on("sync", handleSync);
        awareness.on("change", handleAwarenessChange);
        awareness.on("update", handleAwarenessChange);
        awareness.on("change", handlePeerLeft);
        const visits = roomVisitsRef.current;
        const visit = ++visits.latest;
        if (!hasEndedRef.current) provider.connect();

        return () => {
            provider.off("status", handleStatus);
            provider.off("sync", handleSync);
            awareness.off("change", handleAwarenessChange);
            awareness.off("update", handleAwarenessChange);
            awareness.off("change", handlePeerLeft);

            // Unless this effect joined the room again meanwhile
            afterDeliveries(() => {
                if (visits.latest === visit) provider.disconnect();
            });
        };
    }, [
        provider,
        currentUser.id,
        currentUser.name,
        currentUser.image,
        sweepTyping,
        refreshMessages,
        refreshMessagesSoon,
        afterDeliveries,
    ]);

    // The live room. After the effect that uses it, so that its cleanup, which
    // runs in the same order, finds nothing listening any more.
    useEffect(() => {
        // Without a ticket the server would refuse every attempt, and the
        // provider retries forever; stay offline instead.
        if (!openingTicket) return;

        let opened: WebsocketProvider;
        try {
            opened = new WebsocketProvider(
                resolveWebSocketUrl(),
                collabRooms.chat(workspaceId),
                ydoc,
                { connect: false, params: { token: openingTicket.token } },
            );
        } catch (error) {
            reportError("[chat] live room failed", error, {
                throttleKey: "chat-room",
            });
            return;
        }
        refreshAwarenessOnReconnect(opened);
        // It holds timers and a socket, so it may only be made in an effect
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setProvider(opened);

        return () => {
            setProvider(null);
            afterDeliveries(() => destroyProvider(opened));
        };
    }, [openingTicket, workspaceId, ydoc, afterDeliveries]);

    const participants = useMemo(
        () =>
            baseParticipants.map((participant) => ({
                ...participant,
                isTyping: typingUserIds.has(participant.id),
            })),
        [baseParticipants, typingUserIds],
    );

    const typingUsers = useMemo(
        () => participants.filter((participant) => participant.isTyping),
        [participants],
    );

    const clearTyping = useCallback(() => {
        if (!provider) return;
        lastTypingSentRef.current = 0;
        provider.awareness.setLocalStateField("typing", { typingAt: 0 });
    }, [provider]);

    // Someone who opens the chat later must not take the last ping for a new one
    const { schedule: clearTypingLater } = useDebouncedCallback(
        clearTyping,
        TYPING_TIMEOUT_MS,
    );

    const notifyTyping = useCallback(() => {
        if (!provider || !canPost) return;

        const now = Date.now();
        if (now - lastTypingSentRef.current < TYPING_THROTTLE_MS) return;

        lastTypingSentRef.current = now;
        provider.awareness.setLocalStateField("typing", { typingAt: now });
        clearTypingLater();
    }, [provider, canPost, clearTypingLater]);

    const broadcast = useCallback(
        (message: ChatBroadcast) => {
            const yMessages = ydoc.getArray<ChatBroadcast>(MESSAGES_KEY);

            if (yMessages.toArray().some((entry) => entry?.id === message.id)) {
                return;
            }

            yMessages.push([message]);

            // Keep the in-memory CRDT room bounded; PostgreSQL holds the full history
            const overflow = yMessages.length - CHAT_BROADCAST_LIMIT;
            if (overflow > 0) {
                yMessages.delete(0, overflow);
            }
        },
        [ydoc],
    );

    const markFailed = useCallback((localId: string) => {
        setMessages((prev) =>
            prev.map((message) =>
                message.id === localId
                    ? { ...message, deliveryState: "failed" }
                    : message,
            ),
        );
    }, []);

    const attemptDelivery = useCallback(
        async (localId: string, { messageId, body, file }: PendingMessage) => {
            setIsSending(true);
            unsentRef.current.delete(localId);
            try {
                const formData = new FormData();
                formData.set("workspaceId", workspaceId);
                formData.set("userId", currentUser.id);
                formData.set("messageId", messageId);
                formData.set("body", body);
                if (file) formData.set("file", file);

                const result = await sendMessageAction(formData);

                if (!result.success) {
                    // Renewal disconnects
                    if (result.code === "other_user") setAccess("other_user");
                    markFailed(localId);
                    return result.error;
                }

                pendingRef.current.delete(localId);
                storedRef.current.set(result.data.id, {
                    ...result.data,
                    deliveryState: "sent",
                });

                // Swap the optimistic row for the persisted one, keyed by database id
                setMessages((prev) =>
                    sortByCreatedAt(
                        prev
                            .filter((message) => message.id !== localId)
                            .concat({
                                ...result.data,
                                deliveryState: "sent",
                            }),
                    ),
                );

                // Persisted first, fanned out second
                broadcast(result.data);
                return null;
            } catch (error) {
                reportCallFailure("[chat] send call failed", error, {
                    workspaceId,
                });
                markFailed(localId);
                if (file) {
                    return `"${file.name}" could not be sent. Check your connection and try again.`;
                }
                unsentRef.current.add(localId);
                return "Not sent yet. It will be sent when you are back online.";
            } finally {
                setIsSending(false);
            }
        },
        [workspaceId, currentUser.id, broadcast, markFailed],
    );

    const deliver = useCallback(
        async (localId: string, pending: PendingMessage) => {
            const delivery = attemptDelivery(localId, pending);
            deliveriesRef.current.add(delivery);
            try {
                return await delivery;
            } finally {
                deliveriesRef.current.delete(delivery);
            }
        },
        [attemptDelivery],
    );

    const markSending = useCallback((localId: string) => {
        setMessages((prev) =>
            prev.map((message) =>
                message.id === localId
                    ? { ...message, deliveryState: "sending" }
                    : message,
            ),
        );
    }, []);

    /** Sends the waiting messages one by one; false while any still waits. */
    const deliverUnsent = async (): Promise<boolean> => {
        for (const [localId, pending] of Array.from(pendingRef.current)) {
            // Refused, a file, or on its way already
            if (!unsentRef.current.has(localId)) continue;

            markSending(localId);
            const error = await deliver(localId, pending);
            if (unsentRef.current.has(localId)) return false;
            if (error) {
                // Not awaited: after the page is left, the room stays joined
                // only while a delivery is running.
                void import("sonner").then(({ toast }) => toast.error(error));
            }
        }
        return unsentRef.current.size === 0;
    };
    const { arm: retryUnsentLater, nudge: retryUnsentNow } =
        useRetrier(deliverUnsent);

    /** Reports the outcome of a send the user asked for. */
    const settle = useCallback(
        async (error: string | null) => {
            if (unsentRef.current.size > 0) {
                // One that got through proves the connection is back
                if (error) retryUnsentLater();
                else retryUnsentNow();
            }
            if (error) {
                const { toast } = await import("sonner");
                toast.error(error);
            }
        },
        [retryUnsentLater, retryUnsentNow],
    );

    useEffect(() => {
        if (connectionStatus === "synced") retryUnsentNow();
    }, [connectionStatus, retryUnsentNow]);

    const sendMessage = useCallback(
        async (rawBody: string, file: File | null = null) => {
            const body = rawBody.trim();
            if ((body.length === 0 && !file) || !canPost) return;

            const messageId = createMessageId();
            const localId = localMessageId(messageId);

            const pending: PendingMessage = { messageId, body, file };
            pendingRef.current.set(localId, pending);
            clearTyping();

            setMessages((prev) =>
                sortByCreatedAt([
                    ...prev,
                    {
                        id: localId,
                        body,
                        createdAt: new Date().toISOString(),
                        author: {
                            id: currentUser.id,
                            name: currentUser.name,
                            image: currentUser.image ?? null,
                        },
                        // No URL until the server has stored the file
                        attachment: file
                            ? {
                                  url: "",
                                  name: file.name,
                                  type:
                                      chatAttachmentKind(file.name)
                                          ?.contentType ?? file.type,
                                  size: file.size,
                              }
                            : null,
                        deliveryState: "sending",
                    },
                ]),
            );

            await settle(await deliver(localId, pending));
        },
        [canPost, clearTyping, currentUser, deliver, settle],
    );

    const retryMessage = useCallback(
        async (messageId: string) => {
            const pending = pendingRef.current.get(messageId);
            if (!pending) return;

            markSending(messageId);
            await settle(await deliver(messageId, pending));
        },
        [deliver, markSending, settle],
    );

    const seenBy = useChatReadReceipts({
        ydoc,
        workspaceId,
        currentUserId: currentUser.id,
        canWrite: canPost,
        messages,
        initialReceipts: initialReadReceipts,
        isViewingLatest,
    });

    return {
        messages,
        participants,
        typingUsers,
        connectionStatus,
        access,
        isSending,
        seenBy,
        sendMessage,
        notifyTyping,
        retryMessage,
    };
}
