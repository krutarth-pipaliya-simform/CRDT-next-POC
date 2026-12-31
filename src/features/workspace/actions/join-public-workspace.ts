"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import { getUserProfile } from "@/features/auth/lib/current-user";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { isDuplicateMembership } from "@/features/workspace/lib/duplicate-membership";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";
import { reportError } from "@/lib/report-error";

/** Joining gives new people the Member role; it never changes an existing one. */
const ALREADY_GUEST_ERROR =
    "You are already a guest in this workspace, so nothing changed. Ask an admin to make you a Member.";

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
                    where: { userId },
                    select: { role: true },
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
        const membership = workspace.members[0];

        // Before joining: once in, nothing may fail the action.
        const me = membership ? null : await getUserProfile(userId);

        // A double submit loses the insert to the first one: already a member.
        const joined =
            !membership &&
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

        if (!joined) {
            // After a lost insert the other join decided the role: read it.
            const current =
                membership ??
                (await db.workspaceMember.findFirst({
                    where: { workspaceId, userId },
                    select: { role: true },
                }));
            if (current?.role === Role.GUEST) {
                return { error: ALREADY_GUEST_ERROR };
            }
        }

        if (joined) {
            // A board they opened as a visitor then offers editing.
            boardBus.publish(workspaceId, { roleOf: userId });
            await notify({
                type: "MEMBER_JOINED",
                title: `${personLabel(me ?? session.user)} joined the workspace`,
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

        revalidatePath("/dashboard", "layout");
        revalidatePath(`/${workspaceId}`, "layout");

        return { success: true };
    } catch (error) {
        reportError("Join public workspace error:", error);
        return { error: "Failed to join workspace" };
    }
}
