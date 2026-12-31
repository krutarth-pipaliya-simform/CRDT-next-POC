import { Prisma } from "@prisma/client";

/**
 * True when creating a `WorkspaceMember` failed because the person already has
 * one in that workspace (`@@unique([workspaceId, userId])`): another join of
 * theirs finished between the membership check and the insert.
 */
export function isDuplicateMembership(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
    );
}
