"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/features/auth/lib/auth";
import {
    cancelLateBilling,
    cancelWorkspaceBilling,
} from "@/features/billing/lib/cancel-workspace-billing";
import { lockBoard } from "@/features/task/lib/board-lock";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import {
    CONFLICT_ERROR,
    isSerializationConflict,
} from "@/features/workspace/lib/serialization-conflict";
import { db } from "@/lib/db";
import { isMissingRecord } from "@/lib/prisma-errors";
import { reportError } from "@/lib/report-error";
import { deleteUploadFolder } from "@/lib/upload-storage";

/**
 * Deletes the workspace if the caller is an admin now: stopping its billing
 * can take a while, in which they may have lost the role. Returns the billing
 * row that went with it.
 *
 * The locks make a demotion or a second delete wait. They are taken in the
 * order the other membership writes use, the board first, links next (`revokeInvitationsAbove`)
 * and members last, and by id: any other order deadlocks with them.
 */
async function deleteAsAdmin(workspaceId: string, userId: string) {
    return db.$transaction(
        async (tx) => {
            await lockBoard(tx, workspaceId);
            await tx.$queryRaw`SELECT "id" FROM "WorkspaceInvitation" WHERE "workspaceId" = ${workspaceId} ORDER BY "id" FOR UPDATE`;
            await tx.$queryRaw`SELECT "id" FROM "WorkspaceMember" WHERE "workspaceId" = ${workspaceId} ORDER BY "id" FOR UPDATE`;
            // Separate statements, so they see what the locks waited for.
            const admin = await tx.workspaceMember.findFirst({
                where: { workspaceId, userId, role: "ADMIN" },
                select: { id: true },
            });
            if (!admin) {
                const workspace = await tx.workspace.findUnique({
                    where: { id: workspaceId },
                    select: { id: true },
                });
                return workspace ? "not-admin" : "gone";
            }

            const billing = await tx.subscription.findUnique({
                where: { workspaceId },
                select: { stripeCustomerId: true },
            });
            await tx.workspace.delete({ where: { id: workspaceId } });
            return { billing };
        },
        // Read committed, whatever the default: a large workspace is being
        // written to, and that must not abort the delete.
        { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 30_000 },
    );
}

const GONE_ERROR = "This workspace no longer exists";

/** `planUnknown`: Stripe has no record of the plan, and the caller may confirm. */
export type DeleteWorkspaceResult = { error: string; planUnknown?: true };

/**
 * `acceptUnknownPlan` is the second confirmation, given after an answer with
 * `planUnknown`. Everything is checked again; it changes that one case only.
 */
export async function deleteWorkspaceAction(
    workspaceId: string,
    acceptUnknownPlan?: boolean,
): Promise<DeleteWorkspaceResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "Unauthorized" };
    }

    const role = await getWorkspaceRole(workspaceId);
    if (role !== "ADMIN") {
        return { error: "Forbidden: Only admins can delete a workspace" };
    }

    let cancelledPlan = false;
    try {
        // Before the delete, which takes the only record of what to cancel.
        const billing = await cancelWorkspaceBilling(workspaceId, {
            // From the client, so anything but `true` is a no.
            acceptUnknownPlan: acceptUnknownPlan === true,
        });
        if (!billing.success) {
            return billing.planUnknown
                ? { error: billing.error, planUnknown: true }
                : { error: billing.error };
        }
        cancelledPlan = billing.cancelledPlan;

        const deleted = await deleteAsAdmin(workspaceId, session.user.id);
        if (deleted === "gone") return { error: GONE_ERROR };
        if (deleted === "not-admin") {
            return {
                error: `You are no longer an admin of this workspace.${
                    cancelledPlan ? " Its paid plan was cancelled." : ""
                }`,
            };
        }
        await cancelLateBilling(workspaceId, deleted.billing);
        // The messages and documents are gone with the workspace; their
        // files are still on disk, where no row points at them any more.
        await deleteUploadFolder(["chat", workspaceId]);
        await deleteUploadFolder(["documents", workspaceId]);

        revalidatePath("/dashboard", "layout");
    } catch (error) {
        if (isMissingRecord(error)) {
            return { error: GONE_ERROR };
        }
        const conflict = isSerializationConflict(error);
        if (!conflict) {
            reportError("[workspace] delete failed", error, { workspaceId });
        }
        if (cancelledPlan) {
            return {
                error: "The paid plan was cancelled, but the workspace could not be deleted. Try again.",
            };
        }
        return {
            error: conflict ? CONFLICT_ERROR : "Failed to delete workspace",
        };
    }

    redirect("/dashboard");
}
