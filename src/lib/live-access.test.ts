import { liveAccessTtlSeconds } from "./live-access";

function env(NODE_ENV: "test" | "production", value?: string) {
    jest.replaceProperty(process, "env", {
        ...process.env,
        NODE_ENV,
        LIVE_ACCESS_TEST_TTL_SECONDS: value,
    });
}
afterEach(() => jest.restoreAllMocks());

it.each([
    ["test", undefined, 300],
    ["test", "20", 20],
    ["test", "9000", 300],
    ["test", "nonsense", 300],
    ["test", "-5", 300],
    ["production", "20", 300],
] as const)("in %s with %s it is %i seconds", (mode, value, expected) => {
    env(mode, value);
    expect(liveAccessTtlSeconds()).toBe(expected);
});

it.each([
    ["just now", 0, 300],
    ["40 seconds ago", 40_000, 260],
    // Only while the database cannot be asked.
    ["long ago", 9_000_000, 240],
    ["by a server whose clock runs ahead", -5_000, 300],
])("counts from a session check made %s", (_when, age, expected) => {
    env("production");
    expect(liveAccessTtlSeconds(1e12 - age, 1e12)).toBe(expected);
});
