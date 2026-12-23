import { createMessageId } from "@/features/chat/lib/message-id";
import { sendMessageSchema } from "@/schemas/chat";

it("makes a different id each time, in the form the server accepts", () => {
    const ids = Array.from({ length: 50 }, createMessageId);
    expect(new Set(ids).size).toBe(50);
    for (const messageId of ids) {
        expect(
            sendMessageSchema.safeParse({
                workspaceId: "w1",
                userId: "u1",
                messageId,
            }).success,
        ).toBe(true);
    }
    expect(
        sendMessageSchema.safeParse({
            workspaceId: "w1",
            userId: "u1",
            messageId: "mine",
        }).success,
    ).toBe(false);
});
