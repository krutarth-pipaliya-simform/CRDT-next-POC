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

    it("recognises the driver's own 40001, raised at commit", () => {
        const raw = (originalCode: string) =>
            Object.assign(new Error("TransactionWriteConflict"), {
                name: "DriverAdapterError",
                cause: { originalCode, kind: "TransactionWriteConflict" },
            });
        expect(isSerializationConflict(raw("40001"))).toBe(true);
        expect(isSerializationConflict(raw("23505"))).toBe(false);
    });

    it.each(["P2039", "P2010"])("recognises a deadlock in %s", (code) => {
        const around = (originalCode: string) =>
            new Prisma.PrismaClientKnownRequestError("Database error", {
                code,
                clientVersion: "test",
                meta: {
                    driverAdapterError: Object.assign(new Error("postgres"), {
                        name: "DriverAdapterError",
                        cause: { originalCode, kind: "postgres" },
                    }),
                },
            });
        expect(isSerializationConflict(around("40P01"))).toBe(true);
        expect(isSerializationConflict(around("22012"))).toBe(false);
    });

    it("ignores other errors", () => {
        expect(
            isSerializationConflict(
                new Error("x", { cause: { originalCode: "40001" } }),
            ),
        ).toBe(false);
        expect(isSerializationConflict(prismaError("P2002"))).toBe(false);
        expect(isSerializationConflict(new Error("P2034"))).toBe(false);
        expect(isSerializationConflict(null)).toBe(false);
    });
});
