import {
    describeRoster,
    effectiveStatus,
    presenceRoster,
    resolvePresence,
    samePresence,
} from "./resolve-presence";

const state = (userId: string, status: string, idle = false) => ({
    presence: { userId, status, idle },
});

describe("effectiveStatus", () => {
    it("turns an idle Available into Away and leaves the rest alone", () => {
        expect(
            effectiveStatus({ userId: "u", status: "AVAILABLE", idle: true }),
        ).toBe("AWAY");
        expect(
            effectiveStatus({ userId: "u", status: "AVAILABLE", idle: false }),
        ).toBe("AVAILABLE");
        expect(
            effectiveStatus({ userId: "u", status: "BUSY", idle: true }),
        ).toBe("BUSY");
    });
});

describe("resolvePresence", () => {
    it("drops entries that do not parse", () => {
        const online = resolvePresence([
            state("u1", "BUSY"),
            { presence: { userId: "u2", status: "INVISIBLE", idle: false } },
            { user: { id: "u3" } },
            null,
        ]);
        expect([...online]).toEqual([["u1", "BUSY"]]);
    });

    it("uses a user's most present tab", () => {
        const online = resolvePresence([
            state("u1", "AVAILABLE", true),
            state("u1", "AVAILABLE", false),
        ]);
        expect(online.get("u1")).toBe("AVAILABLE");

        const idleEverywhere = resolvePresence([
            state("u1", "AVAILABLE", true),
            state("u1", "AVAILABLE", true),
        ]);
        expect(idleEverywhere.get("u1")).toBe("AWAY");
    });
});

describe("presenceRoster", () => {
    const members = [
        { id: "u1", name: "Cy" },
        { id: "u2", name: "Ada" },
        { id: "u3", name: "Bo" },
        { id: "u4", name: "Al" },
    ];

    it("lists online members first, most present first, then by name", () => {
        const roster = presenceRoster(
            members,
            new Map([
                ["u1", "AWAY" as const],
                ["u3", "AVAILABLE" as const],
                ["stranger", "AVAILABLE" as const],
            ]),
        );
        expect(roster.map((e) => [e.name, e.status])).toEqual([
            ["Bo", "AVAILABLE"],
            ["Cy", "AWAY"],
            ["Ada", "OFFLINE"],
            ["Al", "OFFLINE"],
        ]);
    });

    it("describes the roster in one sentence", () => {
        expect(
            describeRoster(
                presenceRoster(members, new Map([["u3", "BUSY" as const]])),
            ),
        ).toBe("Online: Bo (Busy). 3 offline.");
        expect(
            describeRoster(presenceRoster(members.slice(0, 1), new Map())),
        ).toBe("Nobody online. 1 offline.");
        expect(
            describeRoster(
                presenceRoster(
                    members.slice(0, 1),
                    new Map([["u1", "DO_NOT_DISTURB" as const]]),
                ),
            ),
        ).toBe("Online: Cy (Do not disturb).");
    });
});

describe("samePresence", () => {
    it("compares by content", () => {
        const a = new Map([["u1", "BUSY" as const]]);
        expect(samePresence(a, new Map([["u1", "BUSY" as const]]))).toBe(true);
        expect(samePresence(a, new Map([["u1", "AWAY" as const]]))).toBe(false);
        expect(samePresence(a, new Map())).toBe(false);
    });
});
