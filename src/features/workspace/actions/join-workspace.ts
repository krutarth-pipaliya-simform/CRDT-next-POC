"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import { getUserProfile } from "@/features/auth/lib/current-user";
import { recordActivity } from "@/features/activity/lib/record-activity";
import { notify } from "@/features/notification/lib/notify";
import { isDuplicateMembership } from "@/features/workspace/lib/duplicate-membership";
import { hasInvitedAccess } from "@/features/workspace/lib/invited-access";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { personLabel } from "@/lib/person-label";
import { reportError } from "@/lib/report-error";
import {
    grantsMoreAccess,
    INVITABLE_ROLES,
    joinWorkspaceSchema,
    toWorkspaceRole,
    WORKSPACE_ROLE_LABELS,
    type WorkspaceRole,
} from "@/schemas/workspace";

/** Thrown to roll back the link claim when the role changed under us. */
class RoleChangedError extends Error {}

const UNKNOWN_LINK_ERROR =
    "This invitation link is invalid or no longer exists. Ask your workspace admin for a new one.";
const USED_LINK_ERROR = "This invitation link has already been used";
const EXPIRED_LINK_ERROR = "This invitation link has expired";
const RETRY_LINK_ERROR =
    "Your role in this workspace changed while you were joining. Nothing changed and the link is still unused; open it again to retry.";

function isInvitableRole(
    role: string,
): role is (typeof INVITABLE_ROLES)[number] {
    return (INVITABLE_ROLES as readonly string[]).includes(role);
}

/**
 * Why a link could not be claimed, or null when the person already has the
 * access it grants: a double submit whose other request won is a success.
 */
async function getLostClaimError(
    invitationId: string,
    workspaceId: string,
    userId: string,
    invitedRole: WorkspaceRole,
): Promise<string | null> {
    const [invitation, hasAccess] = await Promise.all([
        db.workspaceInvitation.findUnique({
            where: { id: invitationId },
            select: { usedAt: true, expiresAt: true },
        }),
        hasInvitedAccess(userId, workspaceId, invitedRole),
    ]);
    if (hasAccess) return null;
    // Deleted: an admin revoked it by lowering a role or removing someone.
    if (!invitation) return UNKNOWN_LINK_ERROR;
    if (invitation.usedAt) return USED_LINK_ERROR;
    // Still open: the claim was rolled back because another join of theirs,
    // with less access, finished first.
    return invitation.expiresAt > new Date()
        ? RETRY_LINK_ERROR
        : EXPIRED_LINK_ERROR;
}

export async function joinWorkspaceAction(token: string) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be signed in to join a workspace" };
    }

    const validated = joinWorkspaceSchema.safeParse({ token });
    if (!validated.success) {
        return { error: UNKNOWN_LINK_ERROR };
    }

    let workspaceId: string;
    try {
        const invitation = await db.workspaceInvitation.findUnique({
            where: { token: validated.data.token },
        });

        if (!invitation) {
            return { error: UNKNOWN_LINK_ERROR };
        }

        if (invitation.usedAt) {
            // Accepted in another tab by the same person: take this one in
            // too. The access was granted then; nothing is written here.
            const alreadyIn = await hasInvitedAccess(
                session.user.id,
                invitation.workspaceId,
                invitation.role,
            );
            if (!alreadyIn) return { error: USED_LINK_ERROR };
        } else if (invitation.expiresAt < new Date()) {
            return { error: EXPIRED_LINK_ERROR };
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
        const invitedRole = invitation.role;

        if (existingMember && currentRole) {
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
                        return { error: RETRY_LINK_ERROR };
                    }
                    throw error;
                }
                if (!promoted) {
                    const error = await getLostClaimError(
                        invitation.id,
                        workspaceId,
                        session.user.id,
                        invitedRole,
                    );
                    if (error) return { error };
                } else {
                    // Their open board then offers editing.
                    boardBus.publish(workspaceId, { roleOf: session.user.id });
                }
                revalidatePath(`/${workspaceId}`, "layout");
                revalidatePath("/dashboard", "layout");
            } else if (invitedRole !== currentRole && !invitation.usedAt) {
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
            // Before joining: once in, nothing may fail the action.
            const me = await getUserProfile(userId);
            const joined = await db
                .$transaction(async (tx) => {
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
                })
                .catch((error: unknown) => {
                    // They joined another way meanwhile; the claim rolled back.
                    if (isDuplicateMembership(error)) return false;
                    throw error;
                });

            if (!joined) {
                const error = await getLostClaimError(
                    invitation.id,
                    workspaceId,
                    userId,
                    invitedRole,
                );
                if (error) return { error };
            } else {
                // A visitor's open board of a public workspace.
                boardBus.publish(workspaceId, { roleOf: userId });
                await notify({
                    type: "MEMBER_JOINED",
                    title: `${personLabel(me ?? session.user)} joined the workspace`,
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

        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath("/dashboard", "layout");
    } catch (error) {
        reportError("[workspace] join failed", error);
        return { error: "Failed to join workspace" };
    }

    redirect(`/${workspaceId}`);
}
