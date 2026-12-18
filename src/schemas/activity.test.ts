import { ActivityKind } from "@prisma/client";

import { ACTIVITY_KINDS, activityPayloadSchema } from "./activity";

describe("activity schema", () => {
    it("lists exactly the kinds Prisma knows", () => {
        expect([...ACTIVITY_KINDS].sort()).toEqual(
            Object.values(ActivityKind).sort(),
        );
    });

    it("accepts a stream frame and rejects an unknown kind", () => {
        const frame = {
            id: "e1",
            kind: "TASK_CREATED",
            workspaceId: "w1",
            subject: "Fix",
            detail: null,
            href: "/w1/tasks",
            createdAt: "2026-01-01T00:00:00.000Z",
            actor: { id: "u1", name: null, image: null },
        };
        expect(activityPayloadSchema.safeParse(frame).success).toBe(true);
        expect(
            activityPayloadSchema.safeParse({ ...frame, kind: "DELETED" })
                .success,
        ).toBe(false);
    });
});
