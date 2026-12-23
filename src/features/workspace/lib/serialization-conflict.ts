import { Prisma } from "@prisma/client";

/** What a person sees when a serializable transaction lost a race. */
export const CONFLICT_ERROR =
    "Someone else changed this workspace's members at the same moment. Reload and try again.";

/** Postgres' code for a serializable transaction it had to abort. */
const SERIALIZATION_FAILURE = "40001";

/**
 * The driver adapter's own error, which Prisma lets through unwrapped when
 * Postgres reports the conflict at COMMIT rather than on a query. Checked by
 * shape: the class lives in a package this app does not depend on directly.
 */
function isRawSerializationFailure(error: unknown): boolean {
    if (!(error instanceof Error) || error.name !== "DriverAdapterError") {
        return false;
    }
    const { cause } = error;
    return (
        typeof cause === "object" &&
        cause !== null &&
        "originalCode" in cause &&
        cause.originalCode === SERIALIZATION_FAILURE
    );
}

/**
 * True for Prisma's P2034, or the raw 40001 behind it: Postgres aborted a
 * serializable transaction because a concurrent one would have made the pair's
 * outcome impossible in any order (for example, two admins demoting each other).
 */
export function isSerializationConflict(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        return error.code === "P2034";
    }
    return isRawSerializationFailure(error);
}
