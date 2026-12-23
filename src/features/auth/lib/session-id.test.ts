import { sessionIdOf, startSession } from "./session-id";

it("gives every sign-in its own id, even for the same person", () => {
    const first = startSession({ sub: "u1" }, "u1");
    const second = startSession({ ...first }, "u1");
    expect(first).toMatchObject({ sub: "u1", id: "u1" });
    expect(first.sessionId).toBeTruthy();
    expect(second.sessionId).not.toBe(first.sessionId);
});

it("keeps one id for the life of a session", () => {
    const token = startSession({}, "u1");
    expect(sessionIdOf(token, "u1")).toBe(token.sessionId);
    expect(sessionIdOf(token, "u1")).toBe(token.sessionId);
});

it("uses the user id for sessions from before ids existed", () => {
    expect(sessionIdOf({}, "u1")).toBe("u1");
});
