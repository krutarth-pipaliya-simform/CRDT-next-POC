"use server";

import * as Y from "yjs";

import { auth } from "@/features/auth/lib/auth";
import { missingDocumentUpdateSchema } from "@/schemas/document";

import { getDocument } from "../queries/get-document";

/**
 * What the stored document has and an open page lacks, as a Yjs update. The
 * live room is freed once everybody has left, so someone who comes back to it
 * later may find nobody there to tell them. Null: nothing stored, not
 * readable, or not theirs to read.
 */
export async function getMissingUpdateAction(
    input: unknown,
): Promise<string | null> {
    const session = await auth();
    const validated = missingDocumentUpdateSchema.safeParse(input);
    if (!session?.user?.id || !validated.success) return null;

    const { id, workspaceId, userId, stateVectorBase64 } = validated.data;
    if (userId !== session.user.id) return null;

    // Checks the caller's access itself
    const document = await getDocument(workspaceId, id);
    if (!document?.contentBase64) return null;

    try {
        const missing = Y.diffUpdate(
            Buffer.from(document.contentBase64, "base64"),
            Buffer.from(stateVectorBase64, "base64"),
        );
        return Buffer.from(missing).toString("base64");
    } catch {
        // A damaged copy is reported where it is opened and saved
        return null;
    }
}
