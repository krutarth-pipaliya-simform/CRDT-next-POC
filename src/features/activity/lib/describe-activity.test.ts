import { activityText, describeActivity } from "./describe-activity";

const actor = { id: "u1", name: "Ada", image: null };

describe("describeActivity", () => {
    it("words every kind around its subject", () => {
        expect(
            activityText({
                kind: "DOCUMENT_CREATED",
                subject: "Plan",
                detail: null,
                actor,
            }),
        ).toBe("Ada started the document “Plan”");
        expect(
            activityText({
                kind: "TASK_CREATED",
                subject: "Fix",
                detail: null,
                actor,
            }),
        ).toBe("Ada created the task “Fix”");
        expect(
            activityText({
                kind: "TASK_ASSIGNED",
                subject: "Fix",
                detail: "Bob",
                actor,
            }),
        ).toBe("Ada assigned “Fix” to Bob");
        expect(
            activityText({
                kind: "TASK_COMPLETED",
                subject: "Fix",
                detail: null,
                actor,
            }),
        ).toBe("Ada completed “Fix”");
        expect(
            activityText({
                kind: "MEMBER_JOINED",
                subject: null,
                detail: null,
                actor,
            }),
        ).toBe("Ada joined the workspace");
    });

    it("falls back when the actor or assignee is gone", () => {
        expect(
            activityText({
                kind: "TASK_ASSIGNED",
                subject: "Fix",
                detail: null,
                actor: null,
            }),
        ).toBe("Someone assigned “Fix” to a teammate");
    });

    it("keeps the subject apart for bold rendering", () => {
        expect(
            describeActivity({
                kind: "TASK_COMPLETED",
                subject: "Fix",
                detail: null,
            }),
        ).toEqual({ before: "completed", subject: "Fix", after: null });
    });
});
