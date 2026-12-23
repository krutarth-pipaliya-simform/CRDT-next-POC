import { cookies, headers } from "next/headers";

import { beginSignIn, isSignedOut, markSignedOut } from "./sign-out-marker";

jest.mock("next/headers", () => ({
    cookies: jest.fn(),
    headers: jest.fn(),
}));

const NOW = 1_800_000_000_000;
const DAY_SECONDS = 86_400;
const marker = (time: number) => `converge.signed-out.${time}`;

/** A browser's cookies; what sign-out writes is kept for the next request. */
let jar: Map<string, Record<string, unknown>>;

function useBrowser(...names: string[]): void {
    jar = new Map(names.map((name) => [name, {}]));
    jest.mocked(cookies).mockImplementation(
        async () =>
            ({
                getAll: () => [...jar.keys()].map((name) => ({ name })),
                set: (name: string, _: string, options: object) =>
                    jar.set(name, { ...options }),
                delete: (name: string) => jar.delete(name),
            }) as unknown as Awaited<ReturnType<typeof cookies>>,
    );
    jest.mocked(headers).mockImplementation(
        async () =>
            new Headers({
                cookie: [...jar.keys()].map((name) => `${name}=1`).join("; "),
            }) as unknown as Awaited<ReturnType<typeof headers>>,
    );
}

beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    useBrowser();
});
afterEach(() => jest.useRealTimers());

it("leaves sessions alone in a browser that never signed out", async () => {
    useBrowser("theme", "authjs.session-token", "converge.signed-out.x");
    await expect(isSignedOut({ signedInAt: NOW })).resolves.toBe(false);
    await expect(isSignedOut({})).resolves.toBe(false);
});

it("ends the session that signed out, whenever its cookie comes back", async () => {
    const token = { signedInAt: await beginSignIn() };
    await markSignedOut(token);
    await expect(isSignedOut(token)).resolves.toBe(true);
    jest.advanceTimersByTime(29 * DAY_SECONDS * 1000);
    await expect(isSignedOut({ ...token })).resolves.toBe(true);
});

it("ends sessions from before start times were recorded", async () => {
    await markSignedOut({ id: "u1" });
    await expect(isSignedOut({ id: "u1" })).resolves.toBe(true);
});

it("ends an earlier session that a second sign-in replaced", async () => {
    const replaced = { signedInAt: await beginSignIn() };
    jest.advanceTimersByTime(1000);
    await markSignedOut({ signedInAt: await beginSignIn() });
    await expect(isSignedOut(replaced)).resolves.toBe(true);
});

it("ends the session that signing in as someone else replaces", async () => {
    const first = { signedInAt: await beginSignIn() };
    jar.set("authjs.session-token", {});
    const second = { signedInAt: await beginSignIn() };
    await expect(isSignedOut(first)).resolves.toBe(true);
    await expect(isSignedOut(second)).resolves.toBe(false);
});

it("leaves no marker when there was no session to end", async () => {
    await beginSignIn();
    expect(jar.size).toBe(0);
});

it("accepts a new sign-in at once, even in the same millisecond", async () => {
    const first = { signedInAt: await beginSignIn() };
    await markSignedOut(first);
    const second = { signedInAt: await beginSignIn() };
    await expect(isSignedOut(second)).resolves.toBe(false);
    await expect(isSignedOut(first)).resolves.toBe(true);
});

it("works across servers whose clocks disagree", async () => {
    const first = { signedInAt: await beginSignIn() };
    jest.setSystemTime(NOW - 60_000);
    await markSignedOut(first);
    await expect(isSignedOut(first)).resolves.toBe(true);
    jest.setSystemTime(NOW - 120_000);
    const second = { signedInAt: await beginSignIn() };
    await expect(isSignedOut(second)).resolves.toBe(false);
});

it("is not undone by an older sign-out response arriving last", async () => {
    const second = { signedInAt: NOW - 1000 };
    await markSignedOut(second);
    jar.set(marker(NOW - 5000), {});
    await expect(isSignedOut(second)).resolves.toBe(true);
});

it("only counts a marker the browser sent, not one set in this request", async () => {
    const token = { signedInAt: await beginSignIn() };
    const sent = new Headers({ cookie: "theme=1" });
    await markSignedOut(token);
    jest.mocked(headers).mockResolvedValue(
        sent as unknown as Awaited<ReturnType<typeof headers>>,
    );
    await expect(isSignedOut(token)).resolves.toBe(false);
});

it("keeps one marker, out of reach of scripts, that outlives any session", async () => {
    useBrowser("theme", marker(NOW - 9000), marker(NOW - 5000));
    await markSignedOut(null);
    expect([...jar.keys()]).toEqual(["theme", marker(NOW)]);
    const options = jar.get(marker(NOW));
    expect(options).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: false,
    });
    expect(options?.maxAge).toBeGreaterThan(30 * DAY_SECONDS);
});

it("is a secure cookie wherever the session cookie is", async () => {
    useBrowser("__Secure-authjs.session-token.0");
    await markSignedOut({ signedInAt: NOW });
    expect(jar.get(marker(NOW))).toMatchObject({ secure: true });
});
