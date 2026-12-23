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
