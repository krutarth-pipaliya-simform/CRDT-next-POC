import { z } from "zod";

import { capUploadSize } from "@/lib/upload-rules";

import { pageUserIdSchema } from "./page-user";

export const DOCUMENT_TITLE_MAX = 100;
const TITLE_TOO_LONG = `Title cannot exceed ${DOCUMENT_TITLE_MAX} characters`;

/**
 * The largest Yjs state one save may carry. As base64 it is 8 MiB, which
 * still fits the Server Action body limit (9 MB in `next.config.ts`).
 */
export const DOCUMENT_STATE_MAX_BYTES = 6 * 1024 * 1024;
export const DOCUMENT_TOO_LARGE_ERROR =
    "This document is too large to save. Move part of it to another document, and add images by upload instead of pasting them.";

/** The largest image that can be uploaded into a document. */
export const DOCUMENT_IMAGE_MAX_BYTES = capUploadSize(5 * 1024 * 1024);

export const createDocumentSchema = z.object({
    workspaceId: z.string().min(1, "Workspace ID is required"),
    title: z
        .string()
        .trim()
        .max(DOCUMENT_TITLE_MAX, TITLE_TOO_LONG)
        .optional()
        .default("Untitled Document"),
});

export const updateDocumentSchema = z.object({
    id: z.string().min(1, "Document ID is required"),
    workspaceId: z.string().min(1, "Workspace ID is required"),
    title: z
        .string()
        .trim()
        .min(1, "Title cannot be empty")
        .max(DOCUMENT_TITLE_MAX, TITLE_TOO_LONG),
});

export const deleteDocumentSchema = z.object({
    id: z.string().min(1, "Document ID is required"),
    workspaceId: z.string().min(1, "Workspace ID is required"),
});

export const saveDocumentStateSchema = z.object({
    id: z.string().min(1, "Document ID is required"),
    workspaceId: z.string().min(1, "Workspace ID is required"),
    /** Who opened the page; refused when someone else is logged in by now. */
    userId: pageUserIdSchema,
    // Whether it is a real Yjs update is checked by decoding it on save.
    contentBase64: z
        .string()
        .min(1, "Document content is required")
        .max(
            Math.ceil(DOCUMENT_STATE_MAX_BYTES / 3) * 4,
            DOCUMENT_TOO_LARGE_ERROR,
        ),
});

export const missingDocumentUpdateSchema = z.object({
    id: z.string().min(1, "Document ID is required"),
    workspaceId: z.string().min(1, "Workspace ID is required"),
    /** Who opened the page; refused when someone else is logged in by now. */
    userId: pageUserIdSchema,
    /** What the page has: one short entry per editing session, never text. */
    stateVectorBase64: z.string().min(1).max(1_000_000),
});

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type DeleteDocumentInput = z.infer<typeof deleteDocumentSchema>;
export type SaveDocumentStateInput = z.infer<typeof saveDocumentStateSchema>;

/** An upload to take back: what `uploadDocumentImageAction` answered. */
export const discardDocumentImageSchema = z.object({
    url: z.string().max(500),
    receipt: z.string().max(200),
});
