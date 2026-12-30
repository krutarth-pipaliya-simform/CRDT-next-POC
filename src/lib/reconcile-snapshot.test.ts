import {
    dropDeleted,
    RECONCILE_MARGIN_MS,
    settledBefore,
} from "./reconcile-snapshot";

const row = (id: string, second: number) => ({
    id,
    createdAt: new Date(second * 1000).toISOString(),
});
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

it("drops only what a cut-off snapshot covers and lacks", () => {
    const held = [
        row("new", 90),
        row("gone", 50),
        row("kept", 40),
        row("tied", 30),
        row("older", 10),
    ];
    const snapshot = [row("kept", 40), row("last", 30)];
    const settled = 80_000;
    expect(
        ids(dropDeleted(held, snapshot, { settled, complete: false })),
    ).toEqual(["new", "kept", "tied", "older"]);
    expect(
        ids(dropDeleted(held, snapshot, { settled, complete: true })),
    ).toEqual(["new", "kept"]);
});

it("drops everything settled when a complete snapshot is empty", () => {
    const held = [row("a", 50)];
    const options = { settled: Infinity };
    expect(dropDeleted(held, [], { ...options, complete: true })).toEqual([]);
    expect(dropDeleted(held, [], { ...options, complete: false })).toEqual(
        held,
    );
});

it("trusts a read only up to a margin before it began", () => {
    const asOf = new Date(60_000).toISOString();
    expect(settledBefore(asOf)).toBe(60_000 - RECONCILE_MARGIN_MS);
});
