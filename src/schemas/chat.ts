import { z } from "zod";

import { capUploadSize, toMegabytes } from "@/lib/upload-rules";

import { pageUserIdSchema } from "./page-user";

export const MESSAGE_MAX_LENGTH = 2000;

/** One shared file per message is capped at this size (FR-11). */
export const CHAT_ATTACHMENT_MAX_BYTES = capUploadSize(8 * 1024 * 1024);

/**
 * Signature family a file's bytes must match, checked on the server by
 * `sniffAttachment`. The browser's MIME type is never trusted.
 */
export type ChatAttachmentSignature =
    "png" | "jpeg" | "gif" | "webp" | "pdf" | "zip" | "text";

export interface ChatAttachmentKind {
    /** Content type stored on the message and sent when the file is served. */
    contentType: string;
    signature: ChatAttachmentSignature;
    /** Rendered as a preview in the bubble rather than a download chip. */
    isImage: boolean;
}

/**
 * The chat allow-list, keyed by lower-case extension. SVG and HTML are left
 * out on purpose: both can carry script, and chat files are served from the
 * app's own origin.
 */
export const CHAT_ATTACHMENT_KINDS: Readonly<
    Record<string, ChatAttachmentKind>
> = {
    png: { contentType: "image/png", signature: "png", isImage: true },
    jpg: { contentType: "image/jpeg", signature: "jpeg", isImage: true },
    jpeg: { contentType: "image/jpeg", signature: "jpeg", isImage: true },
    gif: { contentType: "image/gif", signature: "gif", isImage: true },
    webp: { contentType: "image/webp", signature: "webp", isImage: true },
    pdf: { contentType: "application/pdf", signature: "pdf", isImage: false },
    txt: { contentType: "text/plain", signature: "text", isImage: false },
    md: { contentType: "text/markdown", signature: "text", isImage: false },
    csv: { contentType: "text/csv", signature: "text", isImage: false },
    zip: { contentType: "application/zip", signature: "zip", isImage: false },
    docx: {
        contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        signature: "zip",
        isImage: false,
    },
    xlsx: {
        contentType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        signature: "zip",
        isImage: false,
    },
    pptx: {
        contentType:
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        signature: "zip",
        isImage: false,
    },
};

/** For the file picker's `accept` attribute. */
export const CHAT_ATTACHMENT_ACCEPT = Object.keys(CHAT_ATTACHMENT_KINDS)
    .map((extension) => `.${extension}`)
    .join(",");

export const CHAT_ATTACHMENT_TYPES_LABEL =
    "images (PNG, JPG, GIF, WebP), PDF, text, CSV, Markdown, ZIP and Office files";

export function chatAttachmentExtension(fileName: string): string {
    const dot = fileName.lastIndexOf(".");
    return dot === -1 ? "" : fileName.slice(dot + 1).toLowerCase();
}

export function chatAttachmentKind(
    fileName: string,
): ChatAttachmentKind | null {
    return CHAT_ATTACHMENT_KINDS[chatAttachmentExtension(fileName)] ?? null;
}

/** Whether a stored content type is shown inline as an image preview. */
export function isChatImageType(contentType: string): boolean {
    return Object.values(CHAT_ATTACHMENT_KINDS).some(
        (kind) => kind.isImage && kind.contentType === contentType,
    );
}

/**
 * Checks a file's name and size. Shared by the composer (to refuse a file
 * before uploading it) and the server action (which also checks the bytes).
 */
export const chatAttachmentSchema = z
    .instanceof(File, { message: "Attach a file" })
    .refine((file) => file.size > 0, "That file is empty")
    .refine(
        (file) => file.size <= CHAT_ATTACHMENT_MAX_BYTES,
        `Files can be up to ${toMegabytes(CHAT_ATTACHMENT_MAX_BYTES)} MB`,
    )
    .refine(
        (file) => file.name.length <= 200,
        "Rename the file to under 200 characters",
    )
    .refine(
        (file) => chatAttachmentKind(file.name) !== null,
        `That file type can't be shared. Allowed: ${CHAT_ATTACHMENT_TYPES_LABEL}.`,
    );

/** How many messages the shared room keeps, and one refresh may ask about. */
export const CHAT_BROADCAST_LIMIT = 300;

/**
 * A message's time exactly as the server writes it. Looser forms parse too,
 * but the database refuses some of them (no seconds, the year 0).
 */
const chatTimestampSchema = z.iso.datetime().refine((value) => {
    const date = new Date(value);
    const year = date.getUTCFullYear();
    return year >= 1970 && year <= 2100 && date.toISOString() === value;
}, "Invalid message time");

const chatMessageIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const sendMessageSchema = z.object({
    workspaceId: z.string().min(1, "Workspace ID is required"),
    /** Who opened the page; refused when someone else is logged in by now. */
    userId: pageUserIdSchema,
    /**
     * The message row's id, made by the sender (`createMessageId`) and reused
     * on every retry, so a message is stored once however often it is sent.
     */
    messageId: z
        .string()
        .regex(/^[0-9a-f]{32}$/, "Invalid message ID")
        .optional(),
    body: z
        .string()
        // FormData sends every line break as \r\n; count and store what was typed
        .overwrite((value) => value.replace(/\r\n?/g, "\n"))
        .trim()
        .max(
            MESSAGE_MAX_LENGTH,
            `Message cannot exceed ${MESSAGE_MAX_LENGTH} characters`,
        )
        .default(""),
    file: chatAttachmentSchema.optional(),
});

export const refreshMessagesSchema = z.object({
    workspaceId: z.string().min(1, "Workspace ID is required"),
    /** Who opened the page; refused when someone else is logged in by now. */
    userId: pageUserIdSchema,
    /**
     * The oldest message the page has from the database; without it, the
     * latest page of history.
     */
    since: chatTimestampSchema.optional(),
    /** Messages the page has only from the room, which any member can write. */
    unconfirmedIds: z
        .array(chatMessageIdSchema)
        .max(CHAT_BROADCAST_LIMIT)
        .default([]),
});

export const markChatReadSchema = z.object({
    workspaceId: z.string().min(1, "Workspace ID is required"),
    /** Who opened the page; refused when someone else is logged in by now. */
    userId: pageUserIdSchema,
    messageId: z.string().min(1, "Message ID is required"),
});

/**
 * Payloads read back out of the shared CRDT room. Any connected client can
 * write there, so each entry is parsed before it reaches the UI; an entry
 * that does not parse is ignored.
 */
const chatAuthorSchema = z.object({
    id: z.string().min(1),
    name: z.string().nullable(),
    image: z.string().nullable(),
});

/**
 * The exact shape `send-message.ts` stores (`chat/<workspaceId>/<uuid>.<ext>`).
 * A prefix check alone would let a forged room entry point an `<img>` or link
 * at `/api/uploads/chat/../../<anything>` on this origin.
 */
const CHAT_ATTACHMENT_URL =
    /^\/api\/uploads\/chat\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.[a-z0-9]+$/;

const chatAttachmentPayloadSchema = z.object({
    url: z.string().regex(CHAT_ATTACHMENT_URL),
    name: z.string().min(1),
    type: z.string().min(1),
    size: z.number().int().nonnegative(),
});

export const chatBroadcastSchema = z.object({
    id: chatMessageIdSchema,
    body: z.string(),
    createdAt: chatTimestampSchema,
    author: chatAuthorSchema,
    // Entries written before file sharing existed carry no attachment field
    attachment: chatAttachmentPayloadSchema
        .nullish()
        .transform((value) => value ?? null),
});

export const chatReadReceiptSchema = z.object({
    user: chatAuthorSchema,
    lastReadAt: z.iso.datetime(),
});

export const getMessagesSchema = z.object({
    workspaceId: z.string().min(1, "Workspace ID is required"),
    before: z.string().optional(),
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type MarkChatReadInput = z.infer<typeof markChatReadSchema>;
export type GetMessagesInput = z.infer<typeof getMessagesSchema>;
