"use server";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { reportError } from "@/lib/report-error";
import { saveDocumentStateSchema } from "@/schemas/document";

import { mergeDocumentState } from "../lib/document-state";
import { withLockedDocument } from "../lib/locked-document";
import type { SaveFailure } from "../types";

export type SaveDocumentResult =
    | { success: true; data: { id: string; updatedAt: Date } }
    | ({ success: false } & SaveFailure);

/**
 * Merges the client's Yjs state into the stored one; it never replaces it, so
 * a client that missed someone's edits cannot erase them. The title comes
 * from the merged state too (`readDocumentTitle`), so it does not matter who
 * saves. A later rename replaces one its author had seen; of two made at the
 * same time Yjs keeps one by client id, not by time, and the same one for all.
 */
export async function saveDocumentAction(
    input: unknown,
): Promise<SaveDocumentResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return {
            success: false,
            code: "signed_out",
            error: "You are signed out. Log in again in another tab.",
        };
    }

    const validated = saveDocumentStateSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            code: "rejected",
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const { id, workspaceId, userId, contentBase64 } = validated.data;
    if (userId !== session.user.id) {
        return {
            success: false,
            code: "other_user",
            error: "Someone else is logged in on this browser now",
        };
    }

    const role = await getWorkspaceRole(workspaceId);
    if (role !== "ADMIN" && role !== "MEMBER") {
        return {
            success: false,
            code: "forbidden",
            error: "You do not have permission to save documents in this workspace",
        };
    }

    try {
        const incoming = Buffer.from(contentBase64, "base64");

        const result = await withLockedDocument<SaveDocumentResult>(
            { id, workspaceId },
            async (tx, document) => {
                const merged = mergeDocumentState(document.content, incoming);
                if (!merged.ok) {
                    if (merged.unreadable === "stored") {
                        reportError(
                            "Document save error:",
                            new Error("Stored document state is unreadable"),
                            {
                                workspaceId,
                                extra: { documentId: id },
                                throttleKey: `document-unreadable:${id}`,
                            },
                        );
                    }
                    return {
                        success: false,
                        code: "rejected",
                        error:
                            merged.unreadable === "stored"
                                ? "The saved copy of this document is damaged, so it was left untouched. Copy your text into a new document."
                                : "The document data could not be read",
                    };
                }

                const updated = await tx.document.update({
                    where: { id, workspaceId },
                    data: {
                        content: merged.content,
                        ...(merged.title ? { title: merged.title } : {}),
                        updatedAt: new Date(),
                    },
                    select: { id: true, updatedAt: true },
                });
                return { success: true, data: updated };
            },
        );

        return (
            result ?? {
                success: false,
                code: "deleted",
                error: "This document was deleted",
            }
        );
    } catch (error) {
        // The editor tries again every few seconds.
        reportError("Document save error:", error, {
            workspaceId,
            throttleKey: `document-save:${id}`,
        });
        return {
            success: false,
            code: "failed",
            error: "The server could not save the document",
        };
    }
}
