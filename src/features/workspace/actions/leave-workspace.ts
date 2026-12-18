"use server";

import { Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import {
    CONFLICT_ERROR,
    isSerializationConflict,
} from "@/features/workspace/lib/serialization-conflict";
import { db } from "@/lib/db";
import { leaveWorkspaceSchema } from "@/schemas/workspace";

/** Thrown to roll back a leave that would leave the workspace without an admin. */
class NoAdminLeftError extends Error {}

export type LeaveWorkspaceResult =
    { success: true; error?: never } | { success?: false; error: string };

export async function leaveWorkspaceAction(
    workspaceId: string,
    transferToMemberId?: string,
): Promise<LeaveWorkspaceResult> {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return { error: "Unauthorized" };
        }

        const validated = leaveWorkspaceSchema.safeParse({
            workspaceId,
            transferToMemberId,
        });

        if (!validated.success) {
            return {
                error:
                    validated.error.issues[0]?.message ||
                    "Invalid input parameters",
            };
        }

        // Fetch caller's membership record in this workspace
        const currentMember = await db.workspaceMember.findFirst({
            where: {
                workspaceId,
                userId: session.user.id,
            },
        });

        if (!currentMember) {
            return { error: "You are not a member of this workspace" };
        }

        // If the caller is not an ADMIN (e.g. MEMBER or GUEST), they can leave directly
        if (currentMember.role !== Role.ADMIN) {
            await db.workspaceMember.delete({
                where: { id: currentMember.id },
            });

            revalidatePath(`/${workspaceId}`);
            revalidatePath(`/${workspaceId}`, "layout");
            revalidatePath(`/${workspaceId}/settings`);
            revalidatePath(`/${workspaceId}/settings/members`);
            revalidatePath("/dashboard");
            revalidatePath("/dashboard", "layout");

            return { success: true };
        }

        // Caller is an ADMIN: Retrieve other members to validate transfer
        const otherMembers = await db.workspaceMember.findMany({
            where: {
                workspaceId,
                userId: {
                    not: session.user.id,
                },
            },
        });

        // Edge Case 1: Admin is the only member in the workspace
        if (otherMembers.length === 0) {
            return {
                error: "You are the only member in this workspace. You cannot leave without appointing another admin. You can delete the workspace instead if you no longer need it.",
            };
        }

        // Edge Case 2: No new admin specified, and no other admin to stay on
        const hasOtherAdmin = otherMembers.some((m) => m.role === Role.ADMIN);
        if (!transferToMemberId && !hasOtherAdmin) {
            return {
                error: "As an admin, you must transfer ownership to another member before leaving.",
            };
        }

        let targetMember: (typeof otherMembers)[number] | undefined;
        if (transferToMemberId) {
            // Edge Case 3: Admin attempts to transfer to themselves
            if (
                transferToMemberId === currentMember.id ||
                transferToMemberId === session.user.id
            ) {
                return {
                    error: "Cannot transfer ownership to yourself. Please select another eligible member.",
                };
            }

            // Edge Case 4: Target member not found in this workspace
            targetMember = otherMembers.find(
                (m) =>
                    m.id === transferToMemberId ||
                    m.userId === transferToMemberId,
            );

            if (!targetMember) {
                return {
                    error: "The selected member was not found or is not eligible for ownership transfer.",
                };
            }
        }

        // Appoint the new admin (if any) and leave in one serializable
        // transaction that re-counts admins: two admins leaving at once must
        // not both rely on the other staying.
        try {
            await db.$transaction(
                async (tx) => {
                    if (targetMember) {
                        await tx.workspaceMember.update({
                            where: { id: targetMember.id },
                            data: { role: Role.ADMIN },
                        });
                    }
                    await tx.workspaceMember.delete({
                        where: { id: currentMember.id },
                    });
                    const admins = await tx.workspaceMember.count({
                        where: { workspaceId, role: Role.ADMIN },
                    });
                    if (admins === 0) throw new NoAdminLeftError();
                },
                {
                    isolationLevel:
                        Prisma.TransactionIsolationLevel.Serializable,
                },
            );
        } catch (error) {
            if (error instanceof NoAdminLeftError) {
                return {
                    error: "The other admin has just left. Appoint a new admin to leave.",
                };
            }
            if (isSerializationConflict(error))
                return { error: CONFLICT_ERROR };
            throw error;
        }

        revalidatePath(`/${workspaceId}`);
        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath(`/${workspaceId}/settings`);
        revalidatePath(`/${workspaceId}/settings/members`);
        revalidatePath("/dashboard");
        revalidatePath("/dashboard", "layout");

        return { success: true };
    } catch {
        return { error: "Failed to leave workspace. Please try again." };
    }
}
