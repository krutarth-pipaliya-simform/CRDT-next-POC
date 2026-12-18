"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { db } from "@/lib/db";
import {
    grantsMoreAccess,
    INVITABLE_ROLES,
    toWorkspaceRole,
    WORKSPACE_ROLE_LABELS,
} from "@/schemas/workspace";

/** Thrown to roll back the link claim when the role changed under us. */
class RoleChangedError extends Error {}

function isInvitableRole(
    role: string,
): role is (typeof INVITABLE_ROLES)[number] {
    return (INVITABLE_ROLES as readonly string[]).includes(role);
}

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

        // Links only ever grant Member or Guest. An Admin link (hand-made or
        // from before that rule) would otherwise promote existing members.
        if (!isInvitableRole(invitation.role)) {
            return { error: "Invalid invitation link" };
        }

        workspaceId = invitation.workspaceId;

        // Check if user is already a member
        const existingMember = await db.workspaceMember.findFirst({
            where: {
                workspaceId,
                userId: session.user.id,
            },
        });

        const currentRole = existingMember
            ? toWorkspaceRole(existingMember.role)
            : null;
        const invitedRole = toWorkspaceRole(invitation.role);

        if (existingMember && currentRole && invitedRole) {
            if (grantsMoreAccess(invitedRole, currentRole)) {
                // A Guest accepting a Member link is promoted, and the link
                // is used up exactly as a first join would use it.
                // The role update is conditional on the role read above, so a
                // stale link can never overwrite a change made meanwhile (for
                // example an Admin promotion); that rolls the claim back too.
                let promoted: boolean;
                try {
                    promoted = await db.$transaction(async (tx) => {
                        const claimed = await tx.workspaceInvitation.updateMany(
                            {
                                where: {
                                    id: invitation.id,
                                    usedAt: null,
                                    expiresAt: { gt: new Date() },
                                },
                                data: { usedAt: new Date() },
                            },
                        );
                        if (claimed.count !== 1) return false;

                        const changed = await tx.workspaceMember.updateMany({
                            where: {
                                id: existingMember.id,
                                role: existingMember.role,
                            },
                            data: { role: invitation.role },
                        });
                        if (changed.count !== 1) throw new RoleChangedError();
                        return true;
                    });
                } catch (error) {
                    if (error instanceof RoleChangedError) {
                        return {
                            error: "Your role in this workspace changed while you were joining. Nothing changed and the link is still unused; open it again to retry.",
                        };
                    }
                    throw error;
                }
                if (!promoted) {
                    return {
                        error: "This invitation link has already been used",
                    };
                }
                revalidatePath(`/${workspaceId}`, "layout");
                revalidatePath("/dashboard", "layout");
            } else if (invitedRole !== currentRole) {
                // Never demote through a link: tell the person, and leave the
                // link unused for whoever it was meant for.
                const article = currentRole === "ADMIN" ? "an" : "a";
                return {
                    error: `You are already ${article} ${WORKSPACE_ROLE_LABELS[currentRole]} of this workspace. This link gives ${WORKSPACE_ROLE_LABELS[invitedRole]} access, so nothing changed and the link is still unused.`,
                };
            }
        }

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
