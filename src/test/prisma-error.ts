import { Prisma } from "@prisma/client";

/** What Prisma throws for `code`, such as P2002 for a duplicate. */
export function prismaError(code: string): Error {
    return new Prisma.PrismaClientKnownRequestError(code, {
        code,
        clientVersion: "test",
    });
}
