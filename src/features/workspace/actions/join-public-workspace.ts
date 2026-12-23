"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { isDuplicateMembership } from "@/features/workspace/lib/duplicate-membership";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";
import { reportError } from "@/lib/report-error";

export async function joinPublicWorkspaceAction(workspaceId: string) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return { error: "Unauthorized" };
        }

        const userId = session.user.id;

        const workspace = await db.workspace.findUnique({
            where: { id: workspaceId },
            include: {
                members: {
                    select: { userId: true },
                },
            },
        });

        if (!workspace) {
            return { error: "Workspace not found" };
        }

        if (workspace.visibility !== "PUBLIC") {
            return { error: "This workspace is not public" };
        }

        // Check if already a member
        const isMember = workspace.members.some(
            (m: { userId: string }) => m.userId === userId,
        );

        // A double submit loses the insert to the first one: already a member.
        const joined =
            !isMember &&
            (await db.workspaceMember
                .create({
                    data: {
                        workspaceId,
                        userId,
                        role: Role.MEMBER,
                    },
                })
                .then(
                    () => true,
                    (error: unknown) => {
                        if (isDuplicateMembership(error)) return false;
                        throw error;
                    },
                ));

        if (joined) {
            await notify({
                type: "MEMBER_JOINED",
                title: `${personLabel(session.user)} joined the workspace`,
                body: null,
                // Overview, not settings/members — that page is Admin-only
                href: `/${workspaceId}`,
                workspaceId,
                actorId: userId,
                excludeUserIds: [userId],
            });

            await recordActivity({
                workspaceId,
                kind: "MEMBER_JOINED",
                actorId: userId,
                href: `/${workspaceId}`,
            });
        }

        revalidatePath("/dashboard");
        revalidatePath(`/${workspaceId}`);

        return { success: true };
    } catch (error) {
        reportError("Join public workspace error:", error);
        return { error: "Failed to join workspace" };
    }
}
