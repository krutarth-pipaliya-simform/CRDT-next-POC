import { createECDH } from "node:crypto";

function makePair() {
    const curve = createECDH("prime256v1");
    curve.generateKeys();
    return {
        VAPID_PUBLIC_KEY: curve.getPublicKey().toString("base64url"),
        // Node drops leading zero bytes; a key is always 32 bytes.
        VAPID_PRIVATE_KEY: Buffer.concat([
            Buffer.alloc(32 - curve.getPrivateKey().length),
            curve.getPrivateKey(),
        ]).toString("base64url"),
    };
}

const SUBJECT = "mailto:ops@example.com";

/** The module reads the environment once, so every case loads a fresh copy. */
async function load(vars: Record<string, string>) {
    jest.resetModules();
    jest.doMock("@/lib/env", () => ({ env: vars }));
    return import("@/features/push/lib/vapid");
}

beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
});

it("returns the details of a valid pair, and only the public key for the browser", async () => {
    const pair = makePair();
    const { getVapidDetails, getPushPublicKey } = await load({
        ...pair,
        VAPID_SUBJECT: SUBJECT,
    });

    expect(getVapidDetails()).toEqual({
        subject: SUBJECT,
        publicKey: pair.VAPID_PUBLIC_KEY,
        privateKey: pair.VAPID_PRIVATE_KEY,
    });
    expect(getPushPublicKey()).toBe(pair.VAPID_PUBLIC_KEY);
});

it("is off without a word when nothing is set", async () => {
    const { getPushPublicKey } = await load({});
    expect(getPushPublicKey()).toBeNull();
    expect(console.warn).not.toHaveBeenCalled();
});

it.each<[string, () => Record<string, string>]>([
    ["a variable is missing", () => makePair()],
    [
        "the keys belong to different pairs",
        () => ({
            ...makePair(),
            VAPID_PUBLIC_KEY: makePair().VAPID_PUBLIC_KEY,
            VAPID_SUBJECT: SUBJECT,
        }),
    ],
    [
        "a key is garbage",
        () => ({
            VAPID_PUBLIC_KEY: "x",
            VAPID_PRIVATE_KEY: "",
            VAPID_SUBJECT: SUBJECT,
        }),
    ],
    [
        "the private key is not a key",
        () => ({
            ...makePair(),
            VAPID_PRIVATE_KEY: "A",
            VAPID_SUBJECT: SUBJECT,
        }),
    ],
    [
        "the private key is padded, which web-push refuses",
        () => {
            const pair = makePair();
            return {
                ...pair,
                VAPID_PRIVATE_KEY: `${pair.VAPID_PRIVATE_KEY}=`,
                VAPID_SUBJECT: SUBJECT,
            };
        },
    ],
    [
        "the subject is a bare address",
        () => ({ ...makePair(), VAPID_SUBJECT: "ops@example.com" }),
    ],
    [
        "the subject is plain http",
        () => ({ ...makePair(), VAPID_SUBJECT: "http://example.com" }),
    ],
])("is off, warning once, when %s", async (_, vars) => {
    const { getVapidDetails } = await load(vars());
    expect(getVapidDetails()).toBeNull();
    expect(getVapidDetails()).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(1);
});
