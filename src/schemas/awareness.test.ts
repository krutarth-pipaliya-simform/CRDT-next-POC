import {
    chatAwarenessSchema,
    documentAwarenessSchema,
} from "@/schemas/awareness";

const user = { id: "u1", name: "Ada", color: "#e05247", avatarUrl: null };
const avatarOf = (avatarUrl: unknown) =>
    chatAwarenessSchema.parse({ user: { ...user, avatarUrl } }).user.avatarUrl;
const accepts = (cursor: unknown) =>
    documentAwarenessSchema.safeParse({ user, cursor }).success;

it.each([
    "/api/uploads/profiles/3f0c-1.png",
    "https://lh3.googleusercontent.com/a/ACg8=s96-c",
    "https://avatars.githubusercontent.com/u/1?v=4",
])("keeps the picture %s", (url) => {
    expect(avatarOf(url)).toBe(url);
});

it.each([
    // `next/image` throws while rendering these two.
    "/a.png?b=1",
    "nonsense",
    "https://tracker.example/a.png",
    "https://lh3.googleusercontent.com@tracker.example/a.png",
    "/api/uploads/../auth/session",
    `/api/uploads/${"a".repeat(3000)}`,
    { src: "/a.png" },
])("shows initials instead of the picture %p", (url) => {
    expect(avatarOf(url)).toBeNull();
});

it("cuts a very long name instead of hiding the person", () => {
    const parsed = chatAwarenessSchema.parse({
        user: { ...user, name: "a".repeat(500) },
    });
    expect(parsed.user.name).toHaveLength(100);
});

it("accepts only cursors Yjs can read", () => {
    const at = { type: null, tname: "default", item: null, assoc: 0 };
    const id = { client: 1, clock: 0 };
    expect(accepts(undefined)).toBe(true);
    expect(accepts(null)).toBe(true);
    expect(accepts({ anchor: at, head: at })).toBe(true);
    expect(accepts({ anchor: { item: id }, head: { type: id } })).toBe(true);

    for (const bad of [
        null,
        {},
        { ...at, tname: null },
        { ...at, tname: "other" },
        { item: { client: 1 } },
        { item: { client: 1, clock: -1 } },
        { item: { client: "1", clock: 0.5 } },
    ]) {
        expect(accepts({ anchor: at, head: bad })).toBe(false);
        expect(accepts({ anchor: bad, head: at })).toBe(false);
    }
});
