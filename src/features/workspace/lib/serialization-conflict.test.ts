import { Prisma } from "@prisma/client";

import { isSerializationConflict } from "./serialization-conflict";

function prismaError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("conflict", {
        code,
        clientVersion: "test",
    });
}

describe("isSerializationConflict", () => {
    it("recognises P2034", () => {
        expect(isSerializationConflict(prismaError("P2034"))).toBe(true);
    });

    it("ignores other errors", () => {
        expect(isSerializationConflict(prismaError("P2002"))).toBe(false);
        expect(isSerializationConflict(new Error("P2034"))).toBe(false);
        expect(isSerializationConflict(null)).toBe(false);
    });
});
