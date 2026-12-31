import type { JWT } from "next-auth/jwt";
import { cookies, headers } from "next/headers";

/**
 * Makes signing out stick. The proxy renews the session cookie on every
 * request, so a response that was already on its way when the person signed out
 * can put the cookie back. Sign-out therefore also leaves a marker cookie that
 * says when it happened, and a session that began before then is ignored in this
 * browser, however late its cookie arrives.
 *
 * The time is in the cookie's name, so a slow, older sign-out response cannot
 * overwrite a newer marker; the latest one counts.
 */
const MARKER_PREFIX = "converge.signed-out.";
const SESSION_COOKIE = /^(__Secure-)?authjs\.session-token(\.\d+)?$/;
const MARKER_NAME = /^converge\.signed-out\.(\d{1,15})$/;

/**
 * Longer than a session cookie can live (30 days by default in Auth.js), so a
 * marker never expires before a cookie it guards against.
 */
const MARKER_MAX_AGE_SECONDS = 60 * 60 * 24 * 31;

/** When this browser last signed out (ms epoch), or null if it has not. */
function lastSignOut(names: string[]): number | null {
    const times = names.flatMap((name) => {
        const match = MARKER_NAME.exec(name);
        return match ? [Number(match[1])] : [];
    });
    return times.length > 0 ? Math.max(...times) : null;
}

/**
 * Whether this browser signed out after the session began. Sessions from before
 * start times were recorded count as older than any sign-out.
 */
export async function isSignedOut(token: JWT): Promise<boolean> {
    // The cookies as sent, which is also where Auth.js reads the session.
    // `cookies()` would include a marker set earlier in this same request, and
    // an action that signs out could then not show its result on the page.
    const sent = (await headers()).get("cookie") ?? "";
    const names = sent.split(";").map((pair) => pair.split("=")[0].trim());
    const signedOutAt = lastSignOut(names);
    return signedOutAt !== null && (token.signedInAt ?? 0) <= signedOutAt;
}

/**
 * Call when a sign-in succeeds; returns the start time for its token. Signing
 * in over another session ends that one, so its late responses cannot switch
 * the browser back to it. The time is always after this browser's last
 * sign-out, even when another server's clock runs ahead.
 */
export async function beginSignIn(): Promise<number> {
    const names = (await cookies()).getAll().map(({ name }) => name);
    const endedAt = names.some((name) => SESSION_COOKIE.test(name))
        ? await markSignedOut(null)
        : (lastSignOut(names) ?? 0);
    return Math.max(Date.now(), endedAt + 1);
}

/**
 * Record that every session this browser has had until now is over. Returns the
 * time recorded.
 */
export async function markSignedOut(token: JWT | null): Promise<number> {
    const store = await cookies();
    const names = store.getAll().map(({ name }) => name);
    const signedOutAt = Math.max(
        Date.now(),
        token?.signedInAt ?? 0,
        lastSignOut(names) ?? 0,
    );

    const current = `${MARKER_PREFIX}${signedOutAt}`;
    for (const name of names) {
        if (MARKER_NAME.test(name) && name !== current) {
            store.delete(name);
        }
    }
    // Same attributes as the session cookie, so the two always travel together.
    store.set(current, "1", {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: names.some((name) => name.startsWith("__Secure-authjs.")),
        maxAge: MARKER_MAX_AGE_SECONDS,
    });
    return signedOutAt;
}
