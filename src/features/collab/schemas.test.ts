import { collabTargetSchema } from "./schemas";

describe("collabTargetSchema", () => {
    it("accepts a document, chat or presence room", () => {
        expect(
            collabTargetSchema.safeParse({
                kind: "document",
                workspaceId: "ws1",
                documentId: "d1",
            }).success,
        ).toBe(true);
        expect(
            collabTargetSchema.safeParse({
                kind: "presence",
                workspaceId: "ws1",
            }).success,
        ).toBe(true);
        expect(
            collabTargetSchema.safeParse({ kind: "chat", workspaceId: "ws1" })
                .success,
        ).toBe(true);
    });

    it("rejects unknown kinds, missing ids and oversized ids", () => {
        expect(
            collabTargetSchema.safeParse({ kind: "board", workspaceId: "ws1" })
                .success,
        ).toBe(false);
        expect(
            collabTargetSchema.safeParse({
                kind: "document",
                workspaceId: "ws1",
            }).success,
        ).toBe(false);
        expect(
            collabTargetSchema.safeParse({
                kind: "chat",
                workspaceId: "x".repeat(65),
            }).success,
        ).toBe(false);
    });
});
