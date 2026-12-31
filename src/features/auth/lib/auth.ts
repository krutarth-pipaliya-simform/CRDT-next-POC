import { PrismaAdapter } from "@auth/prisma-adapter";
import bcrypt from "bcryptjs";
import NextAuth from "next-auth";
import { decode } from "next-auth/jwt";
import { cookies } from "next/headers";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";

import {
    admitProviderSignIn,
    claimUnverifiedAccount,
    fillProfile,
} from "@/features/auth/lib/claim-account";
import { findUserByEmail } from "@/features/auth/lib/find-user";
import {
    provenEmail,
    requestGitHubProfile,
} from "@/features/auth/lib/provider-email";
import { db } from "@/lib/db";
import { loginSchema } from "@/schemas/auth";

import { checkSession } from "./session-check";
import { sessionIdOf, startSession } from "./session-id";
import { beginSignIn, isSignedOut, markSignedOut } from "./sign-out-marker";

/** The session cookie as this request leaves it, and not as it was sent. */
async function currentSessionCookie(name: string): Promise<string> {
    return (await cookies())
        .getAll()
        .filter((cookie) => cookie.name.startsWith(name))
        .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
        .map(({ value }) => value)
        .join("");
}

const adapter = PrismaAdapter(db);

export const {
    handlers,
    auth,
    signIn,
    signOut,
    unstable_update: updateSession,
} = NextAuth({
    adapter: {
        ...adapter,
        // Auth.js always stores a new address as unverified, but the `signIn`
        // callback lets only verified ones get here.
        createUser: (user) =>
            adapter.createUser!({
                ...user,
                emailVerified: user.email ? new Date() : null,
            }),
        // Links a Google or GitHub sign-in to the account with that address
        // whatever its letter case. Auth.js lower-cases the provider's address
        // before asking, and before creating a new user.
        //
        // Auth.js asks only to link a sign-in whose address the provider has
        // verified (see the `signIn` callback), so an account that never
        // verified it is claimed here, in the read that Auth.js goes on with. A
        // provider that asks before the address is proven (email links,
        // passkeys) must not be added without changing this.
        async getUserByEmail(email) {
            let user = await findUserByEmail(email);
            if (user?.email && !user.emailVerified) {
                await claimUnverifiedAccount({ ...user, email: user.email });
                user = await findUserByEmail(user.email);
            }
            return user?.email ? { ...user, email: user.email } : null;
        },
    },
    pages: {
        signIn: "/login",
    },
    providers: [
        Google({
            clientId: process.env.AUTH_GOOGLE_ID,
            clientSecret: process.env.AUTH_GOOGLE_SECRET,
            allowDangerousEmailAccountLinking: true,
            // Not only the `signIn` callback's work: that lets a linked sign-in
            // through, and a claim can remove the link just after. Auth.js would
            // then join it to the account again by an unproven address.
            profile: (profile) => ({
                id: profile.sub,
                name: profile.name,
                email: provenEmail(profile),
                image: profile.picture,
            }),
            authorization: {
                params: {
                    prompt: "select_account",
                },
            },
        }),
        GitHub({
            clientId: process.env.AUTH_GITHUB_ID,
            clientSecret: process.env.AUTH_GITHUB_SECRET,
            allowDangerousEmailAccountLinking: true,
            userinfo: {
                request: ({ tokens }: { tokens: { access_token?: string } }) =>
                    requestGitHubProfile(tokens.access_token),
            },
        }),
        Credentials({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
            },
            async authorize(credentials) {
                const validated = loginSchema.safeParse(credentials);
                if (!validated.success) {
                    return null;
                }

                const { email, password } = validated.data;
                // As typed: it tells apart two old accounts whose addresses
                // differ only by letter case (see `findUserByEmail`).
                const user = await findUserByEmail(
                    typeof credentials.email === "string"
                        ? credentials.email
                        : email,
                );

                if (!user) {
                    return null;
                }

                // The hash is read only here. The session version must come from
                // the same read: with a later one, a sign-in that overlaps a
                // password change would outlive it.
                const stored = await db.user.findUnique({
                    where: { id: user.id },
                    select: { password: true, sessionVersion: true },
                });
                if (!stored?.password) {
                    return null;
                }

                const isValid = await bcrypt.compare(password, stored.password);

                if (!isValid) {
                    return null;
                }

                if (!user.emailVerified) {
                    throw new Error("email_not_verified");
                }

                return { ...user, sessionVersion: stored.sessionVersion };
            },
        }),
    ],
    session: {
        strategy: "jwt",
    },
    jwt: {
        // Every read of the session starts here, also the one without the
        // `jwt` callback: an OAuth sign-in links the new account to the user
        // the cookie names. A session that ended (signed out, user deleted,
        // new password) therefore decodes to a token that names nobody.
        async decode(params) {
            const token = await decode(params);
            if (!token) return token;
            if (await isSignedOut(token)) return {};

            const checked = await checkSession(token);
            if (checked) return checked;

            // The page that a password change renders again still gets the
            // cookie the browser sent; the change has already replaced it.
            const current = await currentSessionCookie(params.salt);
            if (!current || current === params.token) return {};
            const renewed = await decode({ ...params, token: current });
            return (renewed && (await checkSession(renewed))) ?? {};
        },
    },
    callbacks: {
        // Runs before Auth.js looks for, links or creates an account.
        async signIn({ account, profile }) {
            return !account || account.type === "credentials"
                ? true
                : admitProviderSignIn(account, profile);
        },
        async jwt({ token, user }) {
            if (user?.id) {
                token.signedInAt = await beginSignIn();
                return startSession(token, user.id, user.sessionVersion);
            }

            // Returning null makes Auth.js clear the session cookie, so every
            // later check (proxy, pages, actions) sees no session. Nothing
            // else here: `trigger: "update"` carries data from the browser.
            return token.id || token.sub ? token : null;
        },
        async session({ session, token }) {
            if (session.user) {
                const userId =
                    typeof token.id === "string"
                        ? token.id
                        : typeof token.sub === "string"
                          ? token.sub
                          : session.user.id;
                if (userId) {
                    session.user.id = userId;
                    session.sessionId = sessionIdOf(token, userId);
                    session.sessionVersion = token.sessionVersion ?? 0;
                    session.checkedAt = token.userCheckedAt;
                }
            }
            return session;
        },
    },
    events: {
        async linkAccount({ user, profile }) {
            if (user.id && !user.name) await fillProfile(user.id, profile);
        },
        // Runs on every sign-out, before the session cookie is cleared.
        async signOut(message) {
            await markSignedOut("token" in message ? message.token : null);
        },
    },
});
