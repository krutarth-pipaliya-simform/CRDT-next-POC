import { Prisma } from "@prisma/client";

/** What a person sees when a serializable transaction lost a race. */
export const CONFLICT_ERROR =
    "Someone else changed this workspace's members at the same moment. Reload and try again.";

/**
 * True for Prisma's P2034: Postgres aborted a serializable transaction
 * because a concurrent one would have made the pair's outcome impossible
 * in any order (for example, two admins demoting each other).
 */
export function isSerializationConflict(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
    );
}
