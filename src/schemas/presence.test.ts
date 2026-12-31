import { UserStatus } from "@prisma/client";

import {
    USER_STATUSES,
    presenceStateSchema,
    updateUserStatusSchema,
} from "./presence";

describe("presence schemas", () => {
    it("lists exactly the statuses Prisma knows", () => {
        expect([...USER_STATUSES].sort()).toEqual(
            Object.values(UserStatus).sort(),
        );
    });

    it("accepts a known status and rejects anything else", () => {
        expect(
            updateUserStatusSchema.safeParse({ status: "BUSY" }).success,
        ).toBe(true);
        expect(
            updateUserStatusSchema.safeParse({ status: "INVISIBLE" }).success,
        ).toBe(false);
    });

    it("parses a peer's presence state strictly", () => {
        expect(
            presenceStateSchema.safeParse({
                userId: "u1",
                status: "AWAY",
                statusAt: 1,
                idle: false,
            }).success,
        ).toBe(true);
        expect(
            presenceStateSchema.safeParse({ userId: "u1", status: "AWAY" })
                .success,
        ).toBe(false);
        expect(
            presenceStateSchema.safeParse({
                userId: "x".repeat(65),
                status: "AWAY",
                statusAt: 1,
                idle: false,
            }).success,
        ).toBe(false);
    });
});
