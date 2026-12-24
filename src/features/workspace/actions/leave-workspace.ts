"use server";

import { Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { auth } from "@/features/auth/lib/auth";
import {
    announceDeparture,
    deleteMembership,
} from "@/features/workspace/lib/delete-membership";
import {
    CONFLICT_ERROR,
    isSerializationConflict,
} from "@/features/workspace/lib/serialization-conflict";
import { boardBus } from "@/lib/board-bus";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { leaveWorkspaceSchema } from "@/schemas/workspace";

const OUTCOME_ERRORS = {
    "not-member": "You are not a member of this workspace",
    "not-admin":
        "You are no longer an admin, so you cannot appoint one. You can still leave the workspace.",
    "only-member":
        "You are the only member in this workspace. You cannot leave without appointing another admin. You can delete the workspace instead if you no longer need it.",
    "needs-transfer":
        "As an admin, you must transfer ownership to another member before leaving.",
    self: "Cannot transfer ownership to yourself. Please select another eligible member.",
    "bad-target":
        "The selected member was not found or is not eligible for ownership transfer.",
} as const;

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

        // Serializable, with every membership read inside, like
        // updateMemberRoleAction: a just-demoted admin must not appoint one,
        // and two admins leaving at once must not both rely on the other
        // staying (Postgres aborts one of them, P2034).
        const userId = session.user.id;
        let newAdminUserId: string | null = null;
        let unassigned: string[] = [];
        let outcome: "ok" | keyof typeof OUTCOME_ERRORS;
        try {
            outcome = await db.$transaction(
                async (tx) => {
                    const caller = await tx.workspaceMember.findFirst({
                        where: { workspaceId, userId },
                        select: { id: true, role: true },
                    });
                    if (!caller) return "not-member" as const;

                    if (caller.role !== Role.ADMIN) {
                        // Leaving takes no admin away, so Members and Guests
                        // may always go, even from a workspace without one.
                        if (transferToMemberId) return "not-admin" as const;
                    } else {
                        const others = await tx.workspaceMember.findMany({
                            where: { workspaceId, userId: { not: userId } },
                            select: { id: true, userId: true, role: true },
                        });
                        if (others.length === 0) return "only-member" as const;

                        if (transferToMemberId) {
                            if (
                                transferToMemberId === caller.id ||
                                transferToMemberId === userId
                            ) {
                                return "self" as const;
                            }
                            const target = others.find(
                                (m) =>
                                    m.id === transferToMemberId ||
                                    m.userId === transferToMemberId,
                            );
                            if (!target) return "bad-target" as const;
                            await tx.workspaceMember.update({
                                where: { id: target.id },
                                data: { role: Role.ADMIN },
                            });
                            newAdminUserId = target.userId;
                        } else if (!others.some((m) => m.role === Role.ADMIN)) {
                            return "needs-transfer" as const;
                        }
                    }

                    unassigned = await deleteMembership(tx, caller.id);
                    return "ok" as const;
                },
                {
                    isolationLevel:
                        Prisma.TransactionIsolationLevel.Serializable,
                },
            );
        } catch (error) {
            if (isSerializationConflict(error))
                return { error: CONFLICT_ERROR };
            throw error;
        }

        if (outcome !== "ok") {
            return { error: OUTCOME_ERRORS[outcome] };
        }

        // The new admin's open board then offers what they may now do.
        if (newAdminUserId) {
            boardBus.publish(workspaceId, { roleOf: newAdminUserId });
        }
        announceDeparture(workspaceId, userId, unassigned);
        revalidatePath(`/${workspaceId}`);
        revalidatePath(`/${workspaceId}`, "layout");
        revalidatePath(`/${workspaceId}/settings`);
        revalidatePath(`/${workspaceId}/settings/members`);
        revalidatePath("/dashboard");
        revalidatePath("/dashboard", "layout");

        return { success: true };
    } catch (error) {
        reportError("[workspace] leave failed", error, { workspaceId });
        return { error: "Failed to leave workspace. Please try again." };
    }
}
