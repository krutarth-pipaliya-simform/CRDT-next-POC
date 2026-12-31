import { toNotificationPayload } from "@/features/notification/lib/serialize";
import type { NotificationItem } from "@/features/notification/types";

const base: NotificationItem = {
    id: "n1",
    type: "MENTION",
    title: "t",
    body: "b",
    href: "/w1",
    workspaceId: "w1",
    readAt: null,
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    actor: null,
};

describe("toNotificationPayload", () => {
    it("serialises dates to ISO strings and a null readAt", () => {
        const payload = toNotificationPayload(base);
        expect(payload.createdAt).toBe("2026-01-02T03:04:05.000Z");
        expect(payload.readAt).toBeNull();
        expect(payload.actor).toBeNull();
    });

    it("does not take a name that starts with @ for an email address", () => {
        const title = "@ada@home joined the workspace";
        expect(toNotificationPayload({ ...base, title }).title).toBe(title);
    });

    it("stays fast on a title that is a long run of @", () => {
        // An ending the pattern refuses, so that it has to try every position.
        const title = `${"@".repeat(100_000)} x`;
        const start = performance.now();
        expect(toNotificationPayload({ ...base, title }).title).toBe(title);
        expect(performance.now() - start).toBeLessThan(1000);
    });

    it("serialises a read date", () => {
        const payload = toNotificationPayload({
            ...base,
            readAt: new Date("2026-02-01T00:00:00.000Z"),
        });
        expect(payload.readAt).toBe("2026-02-01T00:00:00.000Z");
    });

    it("copies only the public actor fields", () => {
        const payload = toNotificationPayload({
            ...base,
            actor: {
                id: "u1",
                name: "Ada",
                image: null,
                ...{ email: "a@b.co" },
            },
        });
        expect(payload.actor).toEqual({
            id: "u1",
            name: "Ada",
            image: null,
        });
        expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
    });

    it.each([
        ["a@b.co joined the workspace", "Someone joined the workspace"],
        ["a@b.co mentioned you in chat", "Someone mentioned you in chat"],
        ["Ada joined the workspace", "Ada joined the workspace"],
        ['You were assigned "Mail a@b.co"', 'You were assigned "Mail a@b.co"'],
    ])("shows the stored title %p as %p", (title, shown) => {
        expect(toNotificationPayload({ ...base, title }).title).toBe(shown);
    });

    it("gives an unnamed actor a neutral label", () => {
        const payload = toNotificationPayload({
            ...base,
            actor: { id: "user-1234", name: null, image: null },
        });
        expect(payload.actor?.name).toBe("Unnamed member 1234");
    });
});
