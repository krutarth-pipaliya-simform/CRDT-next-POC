import { Prisma } from "@prisma/client";

/** True when an update or delete found no row: someone else deleted it first. */
export function isMissingRecord(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
    );
}
