import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { getUserProfile } from "@/features/auth/lib/current-user";
import { getCollabTicketAction } from "@/features/collab/actions/get-collab-ticket";
import { CollaborativeEditor } from "@/features/document/components/editor-wrapper";
import { getDocument } from "@/features/document/queries/get-document";
import { getDocumentTitle } from "@/features/document/queries/get-document-title";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { personLabel } from "@/lib/person-label";
import { asTemplateValue } from "@/lib/tab-title";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface DocumentEditorPageProps {
    params: Promise<{ workspaceId: string; documentId: string }>;
}

export async function generateMetadata({
    params,
}: DocumentEditorPageProps): Promise<Metadata> {
    const { workspaceId, documentId } = await params;
    const title = await getDocumentTitle(workspaceId, documentId);
    return { title: asTemplateValue(title ?? "Document") };
}

export default async function DocumentEditorPage({
    params,
}: DocumentEditorPageProps) {
    const { workspaceId, documentId } = await params;
    const role = await verifyWorkspaceRole(workspaceId, [
        "ADMIN",
        "MEMBER",
        "GUEST",
    ]);

    const session = await auth();
    if (!session?.user?.id) {
        redirect("/login");
    }

    const document = await getDocument(workspaceId, documentId);
    if (!document) {
        notFound();
    }

    const [me, ticket] = await Promise.all([
        getUserProfile(session.user.id),
        getCollabTicketAction({ kind: "document", workspaceId, documentId }),
    ]);

    return (
        <main className="w-full min-w-0">
            <CollaborativeEditor
                document={document}
                workspaceId={workspaceId}
                collabTicket={ticket.success ? ticket.data : null}
                canEdit={role !== "GUEST"}
                currentUser={{
                    id: session.user.id,
                    name: personLabel({
                        id: session.user.id,
                        name: me?.name,
                    }),
                    image: me?.image,
                }}
            />
        </main>
    );
}
