import type { ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SentryScope } from "@/components/layout/sentry-scope";
import { WorkspaceNav } from "@/components/layout/workspace-nav";
import { auth } from "@/features/auth/lib/auth";
import { getCollabTicketAction } from "@/features/collab/actions/get-collab-ticket";
import { APP_NAME } from "@/features/pwa/lib/app-identity";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { getWorkspaceName } from "@/features/workspace/queries/get-workspace-name";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";
import { asTemplateValue, inTitleTemplate } from "@/lib/tab-title";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface WorkspaceLayoutProps {
    children: ReactNode;
    params: Promise<{ workspaceId: string }>;
}

/** "Tasks · Halden Studio · Converge", and the bare name on its overview. */
export async function generateMetadata({
    params,
}: WorkspaceLayoutProps): Promise<Metadata> {
    const { workspaceId } = await params;
    const name = await getWorkspaceName(workspaceId);
    if (!name) return {};
    return {
        title: {
            default: asTemplateValue(name),
            template: `%s · ${inTitleTemplate(name)} · ${APP_NAME}`,
        },
    };
}

export default async function WorkspaceLayout({
    children,
    params,
}: WorkspaceLayoutProps) {
    const { workspaceId } = await params;
    const userRole = await verifyWorkspaceRole(workspaceId, [
        "ADMIN",
        "MEMBER",
        "GUEST",
    ]);

    const session = await auth();
    const [workspace, me, presenceTicket] = await Promise.all([
        getWorkspace(workspaceId),
        session?.user?.id
            ? db.user.findUnique({
                  where: { id: session.user.id },
                  select: { id: true, status: true, statusChangedAt: true },
              })
            : null,
        getCollabTicketAction({ kind: "presence", workspaceId }),
    ]);

    if (!workspace) {
        notFound();
    }

    return (
        <div className="min-h-[calc(100vh-81px)] flex flex-col">
            <SentryScope workspaceId={workspaceId} />
            <WorkspaceNav
                workspaceId={workspaceId}
                userRole={userRole}
                members={workspace.members.map((member) => ({
                    id: member.user.id,
                    name: personLabel(member.user),
                    image: member.user.image,
                }))}
                presence={
                    me
                        ? {
                              currentUserId: me.id,
                              status: me.status,
                              statusAt: me.statusChangedAt.getTime(),
                              ticket: presenceTicket.success
                                  ? presenceTicket.data
                                  : null,
                          }
                        : undefined
                }
            />
            <div className="flex-1 min-w-0 w-full">{children}</div>
        </div>
    );
}
