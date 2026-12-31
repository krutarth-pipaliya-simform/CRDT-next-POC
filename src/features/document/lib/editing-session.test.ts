import {
    nextTakeoverTimestamp,
    pickEditingSession,
    resolveEditingSession,
    type EditingSession,
} from "./editing-session";

function session(
    clientId: number,
    joinedAt: number,
    takeoverTimestamp = 0,
): EditingSession {
    return { clientId, sessionId: `s${clientId}`, joinedAt, takeoverTimestamp };
}

const local = (s: EditingSession) => ({
    clientId: s.clientId,
    sessionId: s.sessionId,
    joinedAt: s.joinedAt,
});

describe("pickEditingSession", () => {
    it("prefers the latest takeover", () => {
        const first = session(1, 100);
        const tookOver = session(2, 200, 300);
        expect(pickEditingSession([first, tookOver])).toBe(tookOver);
        expect(pickEditingSession([tookOver, first])).toBe(tookOver);
    });

    it("prefers the tab that opened first when nobody took over", () => {
        const first = session(2, 100);
        const second = session(1, 200);
        expect(pickEditingSession([second, first])).toBe(first);
    });

    it("breaks a tie on the lowest client id", () => {
        const a = session(5, 100);
        const b = session(3, 100);
        expect(pickEditingSession([a, b])).toBe(b);
    });

    it("is undefined for no sessions", () => {
        expect(pickEditingSession([])).toBeUndefined();
    });
});

describe("nextTakeoverTimestamp", () => {
    it("is now, or later than any takeover from a faster clock", () => {
        expect(nextTakeoverTimestamp([session(1, 100)], 500)).toBe(500);
        expect(nextTakeoverTimestamp([session(1, 100, 900)], 500)).toBe(901);
    });

    it.each([Number.MAX_SAFE_INTEGER, Infinity, NaN, 1e300, -5, 900.5])(
        "takes %s for no takeover at all",
        (absurd) => {
            const other = session(1, 100, absurd);
            const next = nextTakeoverTimestamp([other], 500);
            expect(next).toBe(500);
            const mine = session(2, 200, next);
            expect(pickEditingSession([other, mine])).toBe(mine);
            expect(pickEditingSession([mine, other])).toBe(mine);
        },
    );

    it("gives two takeovers at once the same winner everywhere", () => {
        const holder = session(1, 100, 900);
        const next = nextTakeoverTimestamp([holder], 500);
        const b = session(2, 200, next);
        const c = session(3, 300, next);
        expect(pickEditingSession([holder, b, c])).toBe(b);
        expect(pickEditingSession([c, b, holder])).toBe(b);
    });
});

describe("resolveEditingSession", () => {
    it("lets a lone tab edit", () => {
        const only = session(1, 100);
        expect(resolveEditingSession([only], local(only))).toEqual({
            editing: true,
            alone: true,
        });
    });

    it("lets the first tab keep editing when a second opens", () => {
        const first = session(1, 100);
        const second = session(2, 200);
        expect(resolveEditingSession([first, second], local(first))).toEqual({
            editing: true,
            alone: false,
        });
    });

    it("makes a newly opened second tab read-only, not 'taken over'", () => {
        const first = session(1, 100);
        const second = session(2, 200);
        expect(resolveEditingSession([first, second], local(second))).toEqual({
            editing: false,
            reason: "another_session",
        });
    });

    it("tells the first tab it was taken over when the second takes over", () => {
        const first = session(1, 100);
        const second = session(2, 200, 300);
        expect(resolveEditingSession([first, second], local(first))).toEqual({
            editing: false,
            reason: "taken_over",
        });
        expect(resolveEditingSession([first, second], local(second))).toEqual({
            editing: true,
            alone: false,
        });
    });

    it("treats a tab opened after a takeover as just another session", () => {
        const first = session(1, 100);
        const tookOver = session(2, 200, 300);
        const third = session(3, 400);
        expect(
            resolveEditingSession([first, tookOver, third], local(third)),
        ).toEqual({ editing: false, reason: "another_session" });
    });

    it("recognises itself by session id when the client id changed", () => {
        const first = session(1, 100);
        const second = session(2, 200);
        expect(
            resolveEditingSession([first, second], {
                clientId: 99,
                sessionId: first.sessionId,
                joinedAt: first.joinedAt,
            }),
        ).toEqual({ editing: true, alone: false });
    });
});
