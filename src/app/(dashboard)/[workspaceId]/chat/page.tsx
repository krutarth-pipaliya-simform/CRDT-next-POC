import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { getUserProfile } from "@/features/auth/lib/current-user";
import { getCollabTicketAction } from "@/features/collab/actions/get-collab-ticket";
import { ChatPanel } from "@/features/chat/components/chat-panel";
import { getChatReadReceipts } from "@/features/chat/queries/get-chat-read-receipts";
import { getWorkspaceMessages } from "@/features/chat/queries/get-workspace-messages";
import {
    getWorkspaceRole,
    verifyWorkspaceRole,
} from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { personLabel } from "@/lib/person-label";

export const metadata: Metadata = { title: "Chat" };

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface ChatPageProps {
    params: Promise<{ workspaceId: string }>;
}

export default async function ChatPage({ params }: ChatPageProps) {
    const { workspaceId } = await params;
    await verifyWorkspaceRole(workspaceId, ["ADMIN", "MEMBER", "GUEST"]);

    const session = await auth();
    if (!session?.user?.id) {
        redirect("/login");
    }

    const workspace = await getWorkspace(workspaceId);
    if (!workspace) {
        notFound();
    }

    const role = await getWorkspaceRole(workspaceId);
    // Visitors to a public workspace can join it; a guest member cannot.
    const canJoin = !workspace.members.some(
        (member) => member.userId === session.user.id,
    );
    const canPost = role === "ADMIN" || role === "MEMBER";

    const [me, messages, readReceipts, ticket] = await Promise.all([
        getUserProfile(session.user.id),
        getWorkspaceMessages(workspaceId),
        getChatReadReceipts(workspaceId),
        getCollabTicketAction({ kind: "chat", workspaceId }),
    ]);

    // No hero: the chat fills the viewport under the shell, and its own
    // header carries the page heading.
    return (
        <main className="mx-auto w-full max-w-[90rem] px-4 pt-4 pb-5 sm:px-6">
            <ChatPanel
                workspaceId={workspaceId}
                workspaceName={workspace.name}
                initialMessages={messages}
                initialReadReceipts={readReceipts}
                currentUser={{
                    id: session.user.id,
                    name: personLabel({
                        id: session.user.id,
                        name: me?.name,
                    }),
                    image: me?.image ?? null,
                }}
                canPost={canPost}
                canJoin={canJoin}
                collabTicket={ticket.success ? ticket.data : null}
            />
        </main>
    );
}
