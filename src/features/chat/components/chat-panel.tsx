"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { DisplayHeading } from "@/components/paddock/display-heading";

import { usePageUser } from "@/features/collab/hooks/use-page-user";

import { useWorkspaceChat } from "../hooks/use-workspace-chat";
import type { ChatAccess, ChatMessage, ChatReadReceipt } from "../types";
import { MessageComposer } from "./message-composer";
import { MessageList } from "./message-list";
import { PeoplePanel } from "./people-panel";
import { PresenceList } from "./presence-list";
import { TypingIndicator } from "./typing-indicator";
import type { CollabTicket } from "@/lib/collab-rooms";

export interface ChatPanelProps {
    workspaceId: string;
    workspaceName: string;
    initialMessages: ChatMessage[];
    initialReadReceipts: ChatReadReceipt[];
    currentUser: {
        id: string;
        name: string;
        image?: string | null;
    };
    canPost: boolean;
    /** A visitor who could join, as opposed to a guest member who cannot. */
    canJoin: boolean;
    /** From `getCollabTicketAction`; null when it was refused. */
    collabTicket: CollabTicket | null;
}

const ACCESS_NOTICES: Record<Exclude<ChatAccess, "unchanged">, string> = {
    read_only:
        "Your role changed to Guest. You can still read this chat, but not post in it.",
    none: "You no longer have access to this workspace, so new messages have stopped. Copy anything you need before you leave.",
    signed_out:
        "You are signed out, so new messages have stopped. Log in again in another tab and this chat reconnects.",
    other_user:
        "Someone else is logged in on this browser now, so this chat has stopped. Copy anything you need, then reload the page.",
};

/**
 * Size the chat to the viewport left under the shell, so the page itself never
 * scrolls and only the message log does. The CSS height is a close first
 * guess; this corrects it for the real offset (the section tabs wrap on narrow
 * screens) by writing the style directly, outside React's render, so it can
 * never disagree with the server's markup.
 */
function useFillViewport() {
    const frameRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const frame = frameRef.current;
        if (!frame) return;

        const fit = () => {
            const top = frame.getBoundingClientRect().top + window.scrollY;
            const parent = frame.parentElement;
            const bottomGap = parent
                ? Number.parseFloat(getComputedStyle(parent).paddingBottom) || 0
                : 0;
            frame.style.height = `${Math.max(window.innerHeight - top - bottomGap, 0)}px`;
        };

        fit();
        window.addEventListener("resize", fit);
        // Web fonts change the tab widths, and so whether the tabs wrap.
        void document.fonts?.ready.then(fit);

        return () => window.removeEventListener("resize", fit);
    }, []);

    return frameRef;
}

export function ChatPanel({
    workspaceId,
    workspaceName,
    initialMessages,
    initialReadReceipts,
    currentUser: loggedInUser,
    canPost,
    canJoin,
    collabTicket,
}: ChatPanelProps) {
    const currentUser = usePageUser(loggedInUser);
    const frameRef = useFillViewport();
    // The log opens scrolled to the newest message
    const [isViewingLatest, setIsViewingLatest] = useState(true);
    const {
        messages,
        participants,
        typingUsers,
        connectionStatus,
        access,
        seenBy,
        sendMessage,
        notifyTyping,
        retryMessage,
    } = useWorkspaceChat({
        workspaceId,
        initialMessages,
        currentUser,
        canPost,
        initialReadReceipts,
        isViewingLatest,
        collabTicket,
    });

    const handleSend = useCallback(
        (body: string, file: File | null) => {
            void sendMessage(body, file);
        },
        [sendMessage],
    );

    const handleRetry = useCallback(
        (messageId: string) => {
            void retryMessage(messageId);
        },
        [retryMessage],
    );

    return (
        <div
            ref={frameRef}
            className="flex h-[calc(100dvh-11rem)] min-h-[26rem] gap-4"
        >
            <section
                data-testid="chat-panel"
                aria-label="Workspace chat"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-paddock-panel border border-paddock-rule bg-paddock-sheet"
            >
                <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-paddock-rule px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                        <DisplayHeading
                            as="h1"
                            layout="inline"
                            size="sm"
                            serif="Everyone in"
                            heavy={workspaceName}
                        />
                        <p className="m-0 mt-1.5 text-[0.8125rem] text-paddock-subtle">
                            {canPost
                                ? "Text you send while offline goes out when you reconnect. Keep this page open."
                                : "New messages show up here as members send them."}
                        </p>
                    </div>

                    <PresenceList
                        participants={participants}
                        connectionStatus={connectionStatus}
                    />
                </header>

                <MessageList
                    messages={messages}
                    currentUserId={currentUser.id}
                    seenBy={seenBy}
                    onRetry={handleRetry}
                    canPost={canPost}
                    onViewingLatestChange={setIsViewingLatest}
                />

                <div className="shrink-0 px-4 pb-4 sm:px-5">
                    <TypingIndicator typingUsers={typingUsers} />

                    {access !== "unchanged" && (
                        <p
                            role="alert"
                            data-testid="chat-access-notice"
                            className="m-0 mb-3 rounded-xl border-[1.5px] border-paddock-ink px-4 py-3.5 text-sm font-semibold text-paddock-ink"
                        >
                            {ACCESS_NOTICES[access]}
                        </p>
                    )}

                    {canPost ? (
                        <MessageComposer
                            // Stays on screen, so a draft can be copied
                            disabled={
                                access === "read_only" ||
                                access === "none" ||
                                access === "other_user"
                            }
                            onSend={handleSend}
                            onTyping={notifyTyping}
                        />
                    ) : access === "none" ? null : (
                        <p className="m-0 rounded-xl border-[1.5px] border-dashed border-paddock-ink px-4 py-3.5 text-sm text-paddock-subtle">
                            You are viewing this workspace as a guest.{" "}
                            {canJoin
                                ? "Join the workspace from its overview to post messages."
                                : "To post messages, ask an admin to make you a Member."}
                        </p>
                    )}
                </div>
            </section>

            <PeoplePanel
                participants={participants}
                className="hidden lg:flex"
            />
        </div>
    );
}
