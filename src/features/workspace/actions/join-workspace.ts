"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { db } from "@/lib/db";

export async function joinWorkspaceAction(token: string) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be signed in to join a workspace" };
    }

    let workspaceId: string;
    try {
        const invitation = await db.workspaceInvitation.findUnique({
            where: { token },
        });

        if (!invitation) {
            return { error: "Invalid invitation link" };
        }

        if (invitation.usedAt) {
            return { error: "This invitation link has already been used" };
        }

        if (invitation.expiresAt < new Date()) {
            return { error: "This invitation link has expired" };
        }

        workspaceId = invitation.workspaceId;

        // Check if user is already a member
        const existingMember = await db.workspaceMember.findFirst({
            where: {
                workspaceId,
                userId: session.user.id,
            },
        });

        if (!existingMember) {
            // Claim the link inside the transaction: the conditional update
            // matches only while it is unused and unexpired, so of two people
            // accepting the same link at once, exactly one gets it.
            const userId = session.user.id;
            const joined = await db.$transaction(async (tx) => {
                const claimed = await tx.workspaceInvitation.updateMany({
                    where: {
                        id: invitation.id,
                        usedAt: null,
                        expiresAt: { gt: new Date() },
                    },
                    data: { usedAt: new Date() },
                });
                if (claimed.count !== 1) return false;

                await tx.workspaceMember.create({
                    data: {
                        workspaceId,
                        userId,
                        role: invitation.role,
                    },
                });
                return true;
            });

            if (!joined) {
                // Lost the claim. Say why; a double submit by this same
                // person (the other request joined them) is a success.
                const [current, membership] = await Promise.all([
                    db.workspaceInvitation.findUnique({
                        where: { id: invitation.id },
                        select: { expiresAt: true },
                    }),
                    db.workspaceMember.findFirst({
                        where: { workspaceId, userId },
                        select: { id: true },
                    }),
                ]);
                if (!membership) {
                    return {
                        error:
                            current && current.expiresAt < new Date()
                                ? "This invitation link has expired"
                                : "This invitation link has already been used",
                    };
                }
            } else {
                await notify({
                    type: "MEMBER_JOINED",
                    title: `${session.user.name || session.user.email || "Someone"} joined the workspace`,
                    body: null,
                    // Overview, not settings/members — that page is Admin-only
                    href: `/${workspaceId}`,
                    workspaceId,
                    actorId: session.user.id,
                    excludeUserIds: [session.user.id],
                });
                await recordActivity({
                    workspaceId,
                    kind: "MEMBER_JOINED",
                    actorId: session.user.id,
                    href: `/${workspaceId}`,
                });
            }
        }

        revalidatePath(`/${workspaceId}`);
        revalidatePath("/dashboard");
    } catch {
        return { error: "Failed to join workspace" };
    }

    redirect(`/${workspaceId}`);
}
