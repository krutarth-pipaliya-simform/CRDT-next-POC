import { sendMessageSchema } from "./chat";
import { markAllNotificationsReadSchema } from "./notification";
import { moveTaskSchema } from "./task";

// Pages opened before a deploy may not send who opened them.
it.each([
    ["a task", moveTaskSchema],
    ["a message", sendMessageSchema],
    ["the inbox", markAllNotificationsReadSchema],
])("asks an outdated page to reload when it writes %s", (_name, schema) => {
    const { error } = schema.safeParse({});
    const issue = error?.issues.find(({ path }) => path[0] === "userId");
    expect(issue?.message).toMatch(/out of date.*reload/);
});
