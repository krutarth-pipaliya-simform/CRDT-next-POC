"use server";

import { Prisma } from "@prisma/client";

import { auth } from "@/features/auth/lib/auth";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";
import { markChatReadSchema } from "@/schemas/chat";

import { toChatAuthor } from "../lib/message-select";
import type { ChatReadReceipt } from "../types";

export type MarkChatReadResult =
    | { success: true; data: ChatReadReceipt }
    | { success: false; error: string };

/**
 * Moves the caller's read cursor forward to a message they have seen.
 *
 * The client names a message, never a time: the cursor takes that message's
 * own `createdAt`, so a client cannot claim to have read the future. The
 * cursor only ever moves forward. Guests are refused: like presence and
 * typing, a read-only visitor leaves no trace in the channel.
 */
export async function markChatReadAction(
    input: unknown,
): Promise<MarkChatReadResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return {
            success: false,
            error: "Your session has expired. Log in again to keep your place in chat.",
        };
    }

    const validated = markChatReadSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: validated.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const { workspaceId, messageId } = validated.data;
    const userId = session.user.id;
    if (validated.data.userId !== userId) {
        return {
            success: false,
            error: "Someone else is logged in on this browser now",
        };
    }

    const role = await getWorkspaceRole(workspaceId);
    if (role !== "ADMIN" && role !== "MEMBER") {
        return {
            success: false,
            error: "Only workspace members share read receipts",
        };
    }

    try {
        const message = await db.message.findFirst({
            where: { id: messageId, workspaceId },
            select: { createdAt: true },
        });
        if (!message) {
            return {
                success: false,
                error: "That message is no longer in this channel",
            };
        }

        // Forward-only: an older message arriving late never rewinds the cursor
        const advance = () =>
            db.chatReadCursor.updateMany({
                where: {
                    workspaceId,
                    userId,
                    lastReadAt: { lt: message.createdAt },
                },
                data: { lastReadAt: message.createdAt },
            });

        const advanced = await advance();
        if (advanced.count === 0) {
            try {
                await db.chatReadCursor.create({
                    data: {
                        workspaceId,
                        userId,
                        lastReadAt: message.createdAt,
                    },
                });
            } catch (error) {
                // The cursor exists: it is already ahead, or a concurrent
                // first read (perhaps of an older message) created it after
                // the update above found nothing. Advance it if it is behind.
                if (
                    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
                    error.code !== "P2002"
                ) {
                    throw error;
                }
                await advance();
            }
        }

        const cursor = await db.chatReadCursor.findUniqueOrThrow({
            where: { workspaceId_userId: { workspaceId, userId } },
            select: {
                lastReadAt: true,
                user: {
                    select: { id: true, name: true, image: true },
                },
            },
        });

        return {
            success: true,
            data: {
                user: toChatAuthor(cursor.user),
                lastReadAt: cursor.lastReadAt.toISOString(),
            },
        };
    } catch (error) {
        // Every open chat retries this.
        reportError("[chat] read cursor failed", error, {
            workspaceId,
            throttleKey: "chat-read-cursor",
        });
        return { success: false, error: "Failed to record read receipt" };
    }
}
