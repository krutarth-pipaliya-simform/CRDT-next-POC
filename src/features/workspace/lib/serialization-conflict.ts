import { Prisma } from "@prisma/client";

/** What a person sees when a serializable transaction lost a race. */
export const CONFLICT_ERROR =
    "Someone else changed this workspace's members at the same moment. Reload and try again.";

/** Postgres' codes for a transaction it aborted because of another one. */
const SERIALIZATION_FAILURE = "40001";
const DEADLOCK = "40P01";
const CONFLICTS: unknown[] = [SERIALIZATION_FAILURE, DEADLOCK];

/**
 * The driver adapter's own error. Prisma lets it through unwrapped when
 * Postgres reports the conflict at COMMIT rather than on a query. Checked by
 * shape: the class lives in a package this app does not depend on directly.
 */
function isRawConflict(error: unknown): boolean {
    if (!(error instanceof Error) || error.name !== "DriverAdapterError") {
        return false;
    }
    const { cause } = error;
    return (
        typeof cause === "object" &&
        cause !== null &&
        "originalCode" in cause &&
        CONFLICTS.includes(cause.originalCode)
    );
}

/**
 * True for Prisma's P2034, or the raw 40001 behind it: Postgres aborted a
 * serializable transaction because a concurrent one would have made the pair's
 * outcome impossible in any order (for example, two admins demoting each other).
 * Also true for a deadlock, which Prisma has no code of its own for: P2039, or
 * P2010 in raw SQL, around the driver's error. Either way nothing was written
 * and trying again is right.
 */
export function isSerializationConflict(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        return (
            error.code === "P2034" ||
            isRawConflict(error.meta?.driverAdapterError)
        );
    }
    return isRawConflict(error);
}
