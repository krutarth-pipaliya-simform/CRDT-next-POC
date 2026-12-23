import { auth } from "@/features/auth/lib/auth";
import { safeReturnPath } from "@/lib/return-path";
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
        return;
    }

    if (!isLoggedIn && !isPublicRoute && !isServerAction) {
        const callbackUrl = nextUrl.pathname + nextUrl.search;
        const loginUrl = new URL(DEFAULT_UNAUTHENTICATED_REDIRECT, nextUrl);
        if (callbackUrl && callbackUrl !== "/") {
            loginUrl.searchParams.set("callbackUrl", callbackUrl);
        }
        return Response.redirect(loginUrl);
    }
});

export const config = {
    matcher: [
        "/((?!api/auth|api/uploads|api/webhooks|api/cms|monitoring|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
    ],
};
