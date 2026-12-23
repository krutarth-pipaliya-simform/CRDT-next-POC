import { NextResponse } from "next/server";

import { auth } from "@/features/auth/lib/auth";
import { safeReturnPath } from "@/lib/return-path";
import {
    ANONYMOUS_SESSION,
    SESSION_HEADER,
} from "@/features/pwa/lib/constants";
import {
    DEFAULT_LOGIN_REDIRECT,
    DEFAULT_UNAUTHENTICATED_REDIRECT,
    apiAuthPrefix,
    authRoutes,
    isPublicPath,
} from "@/lib/routes";

export const proxy = auth((req) => {
    const { nextUrl } = req;
    const isLoggedIn = !!req.auth;

    const isApiAuthRoute = nextUrl.pathname.startsWith(apiAuthPrefix);
    const isPublicRoute = isPublicPath(nextUrl.pathname);
    const isAuthRoute = authRoutes.includes(nextUrl.pathname);

    if (isApiAuthRoute) {
        return;
    }

    // A Server Action is a POST the page's client code reads as an action
    // result, not as a document; answering it with a redirect makes the page
    // fall into its error boundary with no explanation. Let it through: every
    // action checks auth() itself and reports an expired session, and someone
    // may sign in here after another tab already did.
    const isServerAction =
        req.method === "POST" && req.headers.has("next-action");

    if (isAuthRoute) {
        if (isLoggedIn && !isServerAction) {
            // Already signed in: go on to where the link was leading, such as
            // an invitation, instead of dropping it.
            const returnTo =
                safeReturnPath(nextUrl.searchParams.get("callbackUrl")) ??
                DEFAULT_LOGIN_REDIRECT;
            return Response.redirect(new URL(returnTo, nextUrl));
        }
        return withSessionHeader(ANONYMOUS_SESSION);
    }

    if (!isLoggedIn && !isPublicRoute && !isServerAction) {
        const callbackUrl = nextUrl.pathname + nextUrl.search;
        const loginUrl = new URL(DEFAULT_UNAUTHENTICATED_REDIRECT, nextUrl);
        if (callbackUrl && callbackUrl !== "/") {
            loginUrl.searchParams.set("callbackUrl", callbackUrl);
        }
        return Response.redirect(loginUrl);
    }

    if (req.auth?.sessionId && !isPublicRoute) {
        return withSessionHeader(req.auth.sessionId);
    }
});

/**
 * Tells the service worker which sign-in rendered a page, so it stores the
 * page for that sign-in only and wipes its copies when another one, or none,
 * answers (FR-22). The value is an opaque id, not a credential.
 */
function withSessionHeader(sessionId: string): NextResponse {
    return NextResponse.next({ headers: { [SESSION_HEADER]: sessionId } });
}

export const config = {
    // `api/sync` and `api/push` answer with 401 instead of a redirect;
    // the manifest and worker files must load for signed-out visitors too.
    matcher: [
        "/((?!api/auth|api/uploads|api/webhooks|api/cms|api/sync|api/push|manifest.webmanifest$|sw.js$|sw-push.js$|monitoring|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
    ],
};
