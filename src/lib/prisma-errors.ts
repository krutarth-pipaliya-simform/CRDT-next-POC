import { Prisma } from "@prisma/client";

/** True when an update or delete found no row: someone else deleted it first. */
export function isMissingRecord(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
    );
}

/** True when a new row points at a parent row that does not exist (any more). */
export function isMissingParent(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
    );
}
